# frozen_string_literal: true

require_relative 'netkeep_adapter'

NetKeepOxidized.install!
load Gem.bin_path('oxidized', 'oxidized', NetKeepOxidized::VERSION)
