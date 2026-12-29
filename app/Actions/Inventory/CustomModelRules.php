<?php

namespace App\Actions\Inventory;

use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

final class CustomModelRules
{
    /** @return array<string, mixed> */
    public static function validated(Request $request, bool $creating): array
    {
        $rules = [
            'name' => ['required', 'string', 'max:120'],
            'source' => ['required', Rule::in(['guided', 'raw'])],
            'base_model' => ['required_if:source,guided', 'nullable', 'alpha_dash:ascii', 'max:120'],
            'ruby_source' => ['required_if:source,raw', 'nullable', 'string', 'max:200000'],
            'definition' => ['required_if:source,guided', 'nullable', 'array'],
            'definition.prompt' => ['nullable', 'string', 'max:255'],
            'definition.comment' => ['nullable', 'string', 'max:20'],
            'definition.post_login' => ['nullable', 'string', 'max:255'],
            'definition.enable' => ['nullable', 'boolean'],
            'definition.commands' => ['nullable', 'array', 'max:100'],
            'definition.commands.*' => ['string', 'max:1000'],
            'definition.filters' => ['nullable', 'array', 'max:100'],
            'definition.filters.*' => ['string', 'max:1000'],
            'definition.logout' => ['nullable', 'string', 'max:255'],
        ];
        if ($creating) {
            $rules['slug'] = ['nullable', 'alpha_dash:ascii', 'max:120', 'unique:custom_models,slug'];
        }

        return $request->validate($rules);
    }
}
