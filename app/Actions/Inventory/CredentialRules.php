<?php

namespace App\Actions\Inventory;

use App\Models\CredentialProfile;
use Illuminate\Http\Request;

final class CredentialRules
{
    /**
     * @return array<string, mixed>
     */
    public static function validated(Request $request, ?CredentialProfile $profile = null): array
    {
        return $request->validate([
            'name' => ['required', 'string', 'max:120', 'unique:credential_profiles,name,'.($profile ? $profile->id : 'NULL')],
            'username' => ['nullable', 'string', 'max:255'],
            'password' => [$profile ? 'nullable' : 'required_without:private_key', 'nullable', 'string', 'max:10000'],
            'enable_secret' => ['nullable', 'string', 'max:10000'],
            'private_key' => ['nullable', 'string', 'max:65535'],
            'private_key_passphrase' => ['nullable', 'string', 'max:10000'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);
    }
}
