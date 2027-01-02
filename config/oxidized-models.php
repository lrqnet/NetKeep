<?php

$catalog = file_get_contents(__DIR__.'/oxidized-models.json');

if ($catalog === false) {
    throw new RuntimeException('oxidized_models_unavailable');
}

return json_decode($catalog, true, flags: JSON_THROW_ON_ERROR);
