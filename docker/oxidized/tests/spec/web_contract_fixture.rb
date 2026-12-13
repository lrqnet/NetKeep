# frozen_string_literal: true

require_relative 'spec_helper'
require 'oxidized/web/webapp'
require 'oxidized/hook/exec'
require 'rack/mock'

module WebContractFixture
  TARGET = '12345678-1234-4234-8234-123456789ab1'
  SIMILAR = '12345678-1234-4234-8234-123456789ab2'
  ATTEMPT = 'netkeep:abcd1234-abcd-4abc-8abc-123456789abc'
  RETRY = 'netkeep:abcd1234-abcd-4abc-8abc-123456789abd'
  HEADERS = { 'HTTP_HOST' => 'oxidized', 'HTTP_ACCEPT' => 'application/json' }.freeze

  def setup
    @abort_on_exception = Thread.abort_on_exception
    Oxidized.stubs(:asetus).returns(Asetus.new)
    Oxidized.stubs(:mgr).returns(Oxidized::Manager.new)
    nodes_class, worker_class, hooks_class = engine_classes
    Oxidized.stubs(:hooks).returns(hooks_class.new)
    config = Oxidized.config
    config.resolve_dns = false
    config.threads = 1
    config.use_max_threads = false
    config.interval = 0
    config.retries = 0
    config.next_adds_job = false
    config.source.default = 'fixture'

    @inventory = [
      record(SIMILAR, '192.0.2.10'), record(TARGET, '192.0.2.1'),
      record('router10', '192.0.2.20'), record('router1', '192.0.2.2')
    ]
    use_memory_io
    @nodes = nodes_class.new
    @worker = worker_class.new(@nodes)
    app = Class.new(Oxidized::API::WebApp)
    app.set :nodes, @nodes
    app.set :configuration, { hide_node_vars: [], mtime_from_versions: false }
    app.set :host_authorization, { permitted_hosts: ['oxidized'] }
    @client = Rack::MockRequest.new(app)
  end

  def teardown
    Thread.abort_on_exception = @abort_on_exception
  end

  private

  def engine_classes
    [Oxidized::Nodes, Oxidized::Worker, Oxidized::HookManager]
  end

  def record(name, ip)
    { name: name, ip: ip, group: 'default', input: 'ssh', output: 'fixture', model: 'junos',
      username: 'fixture', password: 'disabled', timeout: 1 }
  end

  def use_memory_io
    use_memory_source
    Oxidized::Output.stubs(:clean_obsolete_nodes)
    writes = @writes = []
    Oxidized.mgr.output['fixture'] = Class.new do
      define_method(:store) do |name, _config, **options|
        writes << [name, options.fetch(:msg)]
        true
      end
      def commitref = 'a' * 40
    end

    # Capture the real exec hook environment without spawning the reporter.
    events = @events = []
    hook = Exec.new
    hook.define_singleton_method(:run_hook) { |ctx| events << make_env(ctx) }
    %i[node_success node_fail post_store].each do |event|
      Oxidized.hooks.registered_hooks[event] << Oxidized::HookManager::RegisteredHook.new('capture', hook)
    end
  end

  def use_memory_source
    inventory = @inventory
    Oxidized.mgr.stubs(:add_source).with('fixture').returns(true)
    Oxidized.mgr.source['fixture'] = Class.new do
      define_method(:load) { |_selector| inventory.map(&:dup) }
    end
  end

  def start_job(status)
    target = node(TARGET)
    started = Time.utc(2026, 1, 1)
    # Complete the job synchronously on the next worker tick. No transport is opened.
    job = stub(node: target, status: status, start: started, end: started + 1, time: 1, config: 'fixture', alive?: false)
    Oxidized::Job.expects(:new).with(target).returns(job)
    @worker.work
    assert target.running?
    refute target.nexted?
    target
  end

  def node(name)
    @nodes.find { |entry| entry.name == name }
  end

  def enqueue(name, from: ATTEMPT, body: JSON.generate('from' => from))
    @client.put("/node/next/#{name}.json", HEADERS.merge('CONTENT_TYPE' => 'application/json', input: body))
  end

  def reload_inventory
    response = @client.get('/reload', HEADERS.dup)
    assert_equal 200, response.status
    assert_equal 'reloaded list of nodes', response.body
  end

  def listing
    response = @client.get('/nodes.json', HEADERS.dup)
    assert_equal 200, response.status
    JSON.parse(response.body)
  end

  def names
    listing.map { |entry| entry.fetch('name') }.sort
  end
end
