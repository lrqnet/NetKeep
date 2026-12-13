# frozen_string_literal: true

require_relative 'netkeep_adapter'

NetKeepOxidized.install_sandbox!
load Gem.bin_path('oxidized', 'oxidized', NetKeepOxidized::VERSION)
