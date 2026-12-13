require 'json'
require 'digest'

manifest = JSON.parse(File.read(File.join(__dir__, 'upstream.json')))
engine = Gem::Specification.find_by_name('oxidized')
web = Gem::Specification.find_by_name('oxidized-web')
abort 'Unexpected Oxidized version' unless engine.version.to_s == manifest.fetch('base')
abort 'Unexpected oxidized-web version' unless web.version.to_s == manifest.fetch('oxidized_web')

manifest.fetch('files').each do |path, sha|
  installed = File.join(engine.full_gem_path, path)
  abort "Unexpected Oxidized file: #{path}" unless Digest::SHA256.file(installed).hexdigest == sha
end
