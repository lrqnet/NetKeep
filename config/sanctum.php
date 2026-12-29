<?php

return [
    // API tokens never fall back to the session guard, so cookies cannot authenticate API calls.
    'stateful' => [],
    'guard' => [],
    'expiration' => null,
    'token_prefix' => 'nk_',
    'middleware' => [],
];
