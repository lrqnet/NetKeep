# frozen_string_literal: true

require 'monitor'
require 'oxidized'

module NetKeepOxidized
  VERSION = '1.0.0'
  # Models removed upstream that existing installations may still reference.
  LEGACY_MODELS = { 'supermicro' => 'edgecos' }.freeze
  UUID = /\Anetkeep:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\z/i
  REVISION = Object.new.freeze

  def self.install!(nodes: Oxidized::Nodes, worker: Oxidized::Worker, hooks: Oxidized::HookManager,
                    manager: Oxidized::Manager)
    raise 'Unsupported Oxidized queue contract' unless Oxidized::VERSION == VERSION

    hooks.prepend(SourceRevision)
    nodes.prepend(Queue)
    worker.prepend(Worker)
    manager.prepend(LegacyModel)
  end

  def self.install_sandbox!(node: Oxidized::Node, hooks: Oxidized::HookManager, manager: Oxidized::Manager)
    raise 'Unsupported Oxidized sandbox contract' unless Oxidized::VERSION == VERSION

    hooks.prepend(PrivateSource)
    node.prepend(PrivateListing)
    manager.prepend(LegacyModel)
  end

  def self.run_uuid(origin)
    origin.is_a?(String) && origin.start_with?('netkeep:') ? origin[UUID, 1] : nil
  end

  # Nodes#load formats the entire source hash when resolution or model loading fails.
  module PrivateEntry
    def to_s = '[redacted node]'
    alias inspect to_s
  end

  module PrivateSource
    def source_node_transform(...)
      super&.extend(PrivateEntry)
    end
  end

  # Oxidized 0.38.1 aliased supermicro to EdgeCOS; 1.0.0 removed the shim.
  # A local model with the legacy name still takes precedence.
  module LegacyModel
    def add_model(name)
      target = LEGACY_MODELS[name.to_s]
      return super if target.nil? || File.exist?(File.join(Oxidized::Config::ROOT, 'model', "#{name}.rb"))

      loaded = super(target)
      model[name.to_s] = model.fetch(target) if loaded
      loaded
    end
  end

  module PrivateListing
    def serialize
      super.merge(vars: {})
    end
  end

  module SourceRevision
    include PrivateSource

    # Carry the opaque approval revision only until the node joins the queue.
    def source_node_transform(node:, node_raw:, context:)
      entry = super
      token = node_raw['netkeep_revision'] if node_raw.is_a?(Hash)
      if entry && !entry[:name].to_s.start_with?('__netkeep_') && token.is_a?(String) && token.match?(/\A[a-f0-9]{64}\z/)
        entry[:vars] = (entry[:vars] || {}).merge(REVISION => token)
      end
      entry
    end
  end

  module TrackedNode
    include PrivateListing

    attr_reader :netkeep_revision

    def self.extended(node)
      node.instance_variable_set(:@netkeep_revision, node.vars.delete(REVISION))
    end

    def same_approval?(other)
      other && netkeep_revision && netkeep_revision == other.netkeep_revision &&
        name == other.name && ip == other.ip && group == other.group &&
        model.class == other.model.class && input == other.input && output == other.output &&
        timeout == other.timeout && vars == other.vars && auth == other.auth
    end

    # Bind identity to the completed job. A subsequent PUT clears last and reuses from.
    def last=(job)
      super
      return unless @last

      uuid = if job.is_a?(Oxidized::Node::JobStruct)
               job.instance_variable_get(:@netkeep_run_uuid)
             elsif job.node.equal?(self)
               NetKeepOxidized.run_uuid(from)
             end
      @last.instance_variable_set(:@netkeep_run_uuid, uuid) if uuid
    end

    def serialize
      result = last
      data = super
      uuid = result&.instance_variable_get(:@netkeep_run_uuid)
      data[:last][:netkeep_run_uuid] = uuid if uuid && result.equal?(last) && data[:last]
      data
    end
  end

  module Queue
    attr_reader :netkeep_gate

    def initialize(...)
      @netkeep_gate = Monitor.new
      super
    end

    def load(...)
      netkeep_gate.synchronize { super }
    end

    def next(...)
      netkeep_gate.synchronize { super }
    end

    def replace(incoming)
      incoming.each { |node| node.extend(TrackedNode) unless node.is_a?(TrackedNode) }
      super
    end

    private

    # Oxidized 1.0.0 calls this under the node-list mutex, matches nodes by
    # group and name, and sorts by last.end.
    def update_nodes(incoming)
      key = ->(node) { [node.group, node.name] }
      previous = group_by(&key)
      counts = incoming.map(&key).tally
      priority = each_with_index.to_h { |node, index| [key.call(node), index] }
      super

      map! do |node|
        candidates = previous[key.call(node)]
        old = candidates&.one? && counts[key.call(node)] == 1 ? candidates.first : nil
        unless node.same_approval?(old)
          node.last = nil
          node.stats = Oxidized::Node::Stats.new
          next node
        end

        # Only the original object can receive the pending worker completion.
        next old if old.running?

        if old.nexted? && NetKeepOxidized.run_uuid(old.from)
          node.from = old.from
          node.nexted = true
        end
        node
      end
      pending, others = partition(&:nexted?)
      replace(pending.sort_by { |node| priority.fetch(key.call(node)) } + others)
    end
  end

  module Worker
    # A worker checks first, clears nexted and shifts the queue in separate steps.
    def work
      @nodes.netkeep_gate.synchronize { super }
    end
  end
end
