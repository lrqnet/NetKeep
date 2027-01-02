<?php

$policy = file_get_contents(__DIR__.'/oxidized-security.json');

if ($policy === false) {
    throw new RuntimeException('oxidized_security_unavailable');
}

return json_decode($policy, true, flags: JSON_THROW_ON_ERROR);
