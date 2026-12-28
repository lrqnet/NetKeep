require '/usr/local/share/netkeep-oxidized/verify'
require 'oxidized'

Dir.chdir(__dir__)
manifest = JSON.parse(File.read('/usr/local/share/netkeep-oxidized/upstream.json'))
manifest.fetch('files').each_key { |path| require path.delete_prefix('lib/').delete_suffix('.rb') }
Dir[File.join(__dir__, 'spec/**/*_spec.rb')].sort.each { |path| require path }

# The base image also ships a distribution copy. Verify the gem selected by the models.
abort 'Unexpected active rubyzip version' unless Gem.loaded_specs.fetch('rubyzip').version.to_s == '3.10.1'
