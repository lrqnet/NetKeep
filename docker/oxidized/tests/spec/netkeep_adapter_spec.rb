# frozen_string_literal: true

require_relative 'web_contract_fixture'
require 'oxidized/source/http'

adapter = File.expand_path('../../netkeep_adapter.rb', __dir__)
require File.exist?(adapter) ? adapter : '/usr/local/share/netkeep-oxidized/netkeep_adapter'

class NetKeepAdapterTest < Minitest::Test
  include WebContractFixture

  def test_reload_preserves_pending_order_and_original_attempts_across_reordered_sources
    assert_equal 200, enqueue(SIMILAR, from: RETRY).status
    assert_equal 200, enqueue(TARGET).status
    @inventory.rotate!
    2.times do
      reload_inventory
      assert_equal [TARGET, SIMILAR], @nodes.take(2).map(&:name)
      assert_equal [ATTEMPT, RETRY], @nodes.select(&:nexted?).map(&:from)
    end
  end

  def test_discard_removed_changed_and_unversioned_work_without_reusing_credentials
    [
      { ip: '192.0.2.51' }, { group: 'group-2' }, { password: 'updated' }, { enable: 'other' },
      { netkeep_revision: 'b' * 64 }, { netkeep_revision: nil }, { netkeep_revision: 'invalid' }
    ].each do |change|
      assert_equal 200, enqueue(TARGET).status
      target_record.merge!(change)
      reload_inventory
      refute node(TARGET).nexted?
      assert_nil node(TARGET).from
      assert_nil node(TARGET).last
      assert_equal target_record[:password], node(TARGET).auth[:password]
      assert_equal target_record[:enable], node(TARGET).vars['enable']
    end
    assert_equal 200, enqueue(TARGET).status
    @inventory.delete(target_record)
    reload_inventory
    assert_nil node(TARGET)
    assert_equal 404, enqueue(TARGET).status
    Oxidized::Job.expects(:new).never
    @worker.work
    assert_empty @events
  end

  def test_pending_job_runs_once_after_reload_and_keeps_its_identity_until_the_next_attempt
    assert_equal 200, enqueue(TARGET).status
    reload_inventory
    active = start_job(:success)
    reload_inventory
    assert_same active, node(TARGET)
    assert active.running?
    assert_equal 200, enqueue(TARGET, from: RETRY).status
    assert_equal ATTEMPT, active.from
    @worker.work
    assert_equal 1, @writes.size
    assert_equal [ATTEMPT, ATTEMPT], @events.map { |env| env.fetch('OX_NODE_FROM') }
    assert_equal ATTEMPT.delete_prefix('netkeep:'), last.fetch('netkeep_run_uuid')
    reload_inventory
    assert_equal ATTEMPT.delete_prefix('netkeep:'), last.fetch('netkeep_run_uuid')
    assert_equal 200, enqueue(TARGET, from: RETRY).status
    assert_nil last
    start_job(:no_connection)
    @worker.work
    assert_equal RETRY.delete_prefix('netkeep:'), last.fetch('netkeep_run_uuid')
    assert_equal RETRY, @events.last.fetch('OX_NODE_FROM')
    target_record[:netkeep_revision] = 'c' * 64
    reload_inventory
    assert_nil last
    assert_nil node(TARGET).from
  end

  def test_sentinels_missing_revisions_and_untagged_requests_are_never_requeued
    @inventory << record('__netkeep_bootstrap__', '192.0.2.8')
    target_record.delete(:netkeep_revision)
    reload_inventory
    assert_equal 200, enqueue('__netkeep_bootstrap__').status
    assert_equal 200, enqueue(TARGET).status
    assert_equal 200, enqueue(SIMILAR, body: '{}').status
    reload_inventory
    refute @nodes.any?(&:nexted?)
    refute @nodes.any?(&:from)
  end

  def test_changed_approval_detaches_the_running_job_from_its_replacement
    assert_equal 200, enqueue(TARGET).status
    active = start_job(:no_connection)
    target_record.merge!(password: 'rotated', netkeep_revision: 'd' * 64)
    reload_inventory
    refute_same active, node(TARGET)
    refute node(TARGET).running?
    refute node(TARGET).nexted?
    assert_equal 'rotated', node(TARGET).auth[:password]
    @worker.work
    assert_equal ATTEMPT, @events.last.fetch('OX_NODE_FROM')
    assert_nil last
  end

  def test_listing_never_exposes_credentials_or_an_untrusted_origin
    ['{}', JSON.generate('from' => 'netkeep:invalid'), JSON.generate('from' => 'other:' + TARGET)].each do |body|
      assert_equal 200, enqueue(TARGET, body: body).status
      start_job(:no_connection)
      @worker.work
      refute last.key?('netkeep_run_uuid')
    end
    payload = JSON.generate(listing)
    %w[private-enable private-password private-username netkeep_revision].each { |secret| refute_includes payload, secret }
    refute_includes payload, 'a' * 64
  end

  def test_model_load_errors_never_print_the_source_credentials_or_revision
    target_record[:model] = 'missing_fixture'
    Oxidized.mgr.stubs(:add_model).with('missing_fixture').returns(false)
    errors = []
    capture = Object.new
    capture.define_singleton_method(:info) { |_message| }
    capture.define_singleton_method(:error) { |message| errors << message }
    @nodes.define_singleton_method(:logger) { capture }

    reload_inventory
    assert_nil node(TARGET)
    assert_equal 1, errors.size
    assert_includes errors.first, 'ModelNotFound'
    assert_includes errors.first, '[redacted node]'
    %w[private-enable private-password private-username].each { |secret| refute_includes errors.first, secret }
    refute_includes errors.first, 'a' * 64

    target_record[:model] = 'junos'
    reload_inventory
    assert_equal 'private-password', node(TARGET).auth[:password]
    assert_equal 'private-enable', node(TARGET).vars['enable']
  end

  def test_sandbox_redacts_source_logs_and_listings_without_changing_the_queue
    hooks = Class.new(Oxidized::HookManager)
    node_class = Class.new(Oxidized::Node)
    NetKeepOxidized.install_sandbox!(node: node_class, hooks: hooks, manager: Class.new(Oxidized::Manager))
    record = target_record.merge(vars: { 'enable' => 'private-enable' })
    entry = hooks.new.source_node_transform(node: record, node_raw: {}, context: self)
    assert_equal '[redacted node]', entry.to_s
    assert_equal '[redacted node]', entry.inspect
    sandbox = node_class.new(entry)
    assert_equal 'private-password', sandbox.auth[:password]
    assert_equal 'private-enable', sandbox.vars['enable']
    assert_empty sandbox.serialize[:vars]
    refute sandbox.is_a?(NetKeepOxidized::TrackedNode)
  end

  def test_legacy_supermicro_devices_load_the_edgecos_model_in_both_engines
    production = Class.new(Oxidized::Manager)
    sandbox = Class.new(Oxidized::Manager)
    NetKeepOxidized.install!(nodes: Class.new(Oxidized::Nodes), worker: Class.new(Oxidized::Worker),
                             hooks: Class.new(Oxidized::HookManager), manager: production)
    NetKeepOxidized.install_sandbox!(node: Class.new(Oxidized::Node), hooks: Class.new(Oxidized::HookManager),
                                     manager: sandbox)
    refute File.exist?(File.join(Oxidized::Config::MODEL_DIR, 'supermicro.rb'))

    [production, sandbox].each do |manager|
      loaded = manager.new
      assert loaded.add_model('supermicro')
      assert_equal EdgeCOS, loaded.model.fetch('supermicro')
      refute loaded.add_model('missing_fixture')
    end
    refute Oxidized::Manager.new.add_model('supermicro')
  end

  private

  def engine_classes
    nodes = Class.new(Oxidized::Nodes)
    worker = Class.new(Oxidized::Worker)
    hooks = Class.new(Oxidized::HookManager)
    NetKeepOxidized.install!(nodes: nodes, worker: worker, hooks: hooks, manager: Class.new(Oxidized::Manager))
    [nodes, worker, hooks]
  end

  def record(name, ip)
    super.merge(netkeep_revision: 'a' * 64, username: 'private-username',
                password: 'private-password', enable: 'private-enable')
  end

  def use_memory_source
    config = Oxidized.config.source.http
    config.url = 'http://fixture.invalid/nodes'
    config.map = %w[name group model ip username password input output timeout].to_h { |key| [key, key] }
    config.vars_map = { 'enable' => 'enable' }
    inventory = @inventory
    Oxidized.mgr.stubs(:add_source).with('fixture').returns(true)
    Oxidized.mgr.source['fixture'] = Class.new(Oxidized::Source::HTTP) do
      define_method(:read_http) { |_uri, _selector| JSON.generate(inventory) }
    end
  end

  def target_record
    @inventory.find { |item| item[:name] == TARGET }
  end

  def last
    listing.find { |entry| entry.fetch('name') == TARGET }.fetch('last')
  end
end
