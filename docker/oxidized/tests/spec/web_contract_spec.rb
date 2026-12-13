# frozen_string_literal: true

require_relative 'web_contract_fixture'

class WebContractTest < Minitest::Test
  include WebContractFixture

  def test_reload_uses_the_current_inventory_and_exact_names
    assert_equal @inventory.map { |record| record[:name] }.sort, names
    assert_equal 404, enqueue('router').status
    assert_equal 404, enqueue(TARGET.chop).status
    assert_equal 400, enqueue(TARGET, body: 'not-json').status
    refute @nodes.any?(&:nexted?)

    assert_equal 200, enqueue('router1').status
    assert_equal ['router1'], @nodes.select(&:nexted?).map(&:name)
    assert_nil node('router10').from

    @inventory.reject! { |record| record[:name] == 'router1' }
    @inventory << record('router11', '192.0.2.21')
    reload_inventory
    assert_equal @inventory.map { |record| record[:name] }.sort, names
    assert_equal 404, enqueue('router1').status
    assert_equal 200, enqueue(TARGET).status
    assert_equal [TARGET], @nodes.select(&:nexted?).map(&:name)
    assert_nil node(SIMILAR).from
    assert_equal ATTEMPT, node(TARGET).from
  end

  def test_running_node_ignores_a_second_accepted_put_and_preserves_the_first_hook_identity
    assert_equal ['ok'], JSON.parse(enqueue(TARGET).body)
    active = start_job(:success)
    response = enqueue(TARGET, from: RETRY)
    assert_equal 200, response.status
    assert_equal ['ok'], JSON.parse(response.body)
    assert_equal ATTEMPT, active.from
    refute active.nexted?

    @worker.work
    refute active.running?
    assert_nil active.from
    assert_equal [[TARGET, "update default/#{TARGET} from #{ATTEMPT}"]], @writes
    assert_equal %w[node_success post_store], @events.map { |env| env.fetch('OX_EVENT') }
    @events.each do |env|
      assert_equal TARGET, env.fetch('OX_NODE_NAME')
      assert_equal ATTEMPT, env.fetch('OX_NODE_FROM')
    end
    last = listing.find { |entry| entry.fetch('name') == TARGET }.fetch('last')
    assert_equal 'success', last.fetch('status')
    assert_equal %w[end start status time], last.keys.sort

    assert_equal 200, enqueue(TARGET, from: RETRY).status
    assert_nil active.last
    start_job(:no_connection)
    @worker.work
    assert_equal 'node_fail', @events.last.fetch('OX_EVENT')
    assert_equal RETRY, @events.last.fetch('OX_NODE_FROM')
    assert_equal 1, @writes.size
  end

  def test_reload_discards_a_pending_request_before_an_interval_zero_worker_picks_it_up
    assert_equal 200, enqueue(TARGET).status
    pending = node(TARGET)
    assert pending.nexted?
    assert_equal ATTEMPT, pending.from
    reload_inventory
    refute_same pending, node(TARGET)
    refute node(TARGET).nexted?
    assert_nil node(TARGET).from
    Oxidized::Job.expects(:new).never
    @worker.work
    assert_empty @events
  end

  def test_reload_replaces_a_running_node_but_the_old_job_keeps_its_hook_identity
    assert_equal 200, enqueue(TARGET).status
    active = start_job(:no_connection)
    reload_inventory
    refute_same active, node(TARGET)
    refute node(TARGET).running?
    assert_nil node(TARGET).from
    @worker.work
    assert_equal ATTEMPT, @events.fetch(0).fetch('OX_NODE_FROM')
    assert_nil node(TARGET).last
  end
end
