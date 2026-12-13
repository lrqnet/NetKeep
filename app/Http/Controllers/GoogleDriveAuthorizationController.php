<?php

namespace App\Http\Controllers;

use App\Models\BackupDestination;
use App\Services\AuditLogger;
use App\Services\GoogleDriveClient;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Inertia\Inertia;
use Symfony\Component\HttpFoundation\Response;

class GoogleDriveAuthorizationController extends Controller
{
    public function start(Request $request): Response
    {
        $validator = Validator::make($request->all(), [
            'name' => ['required', 'string', 'max:120'],
            'client_id' => ['required', 'string', 'max:1000'],
            'client_secret' => ['required', 'string', 'max:10000'],
            'encryption_mode' => ['required', Rule::in(['password', 'keyfile'])],
            'password' => ['required_if:encryption_mode,password', 'nullable', 'string', 'min:16', 'max:10000'],
            'recipient' => ['required_if:encryption_mode,keyfile', 'nullable', 'regex:/^age1[0-9a-z]{58}$/'],
        ]);
        if ($validator->fails()) {
            return back()->withErrors($validator);
        }
        $data = $validator->validated();
        $state = Str::random(64);
        $verifier = Str::random(96);
        $redirect = route('data-protection.google.callback');
        $request->session()->put('google_drive_authorization', Crypt::encryptString(json_encode([
            'state' => $state,
            'verifier' => $verifier,
            'redirect' => $redirect,
            'user_id' => $request->user()->getAuthIdentifier(),
            'created_at' => time(),
            'data' => $data,
        ], JSON_THROW_ON_ERROR)));

        $query = http_build_query([
            'client_id' => $data['client_id'],
            'redirect_uri' => $redirect,
            'response_type' => 'code',
            'scope' => 'https://www.googleapis.com/auth/drive.file',
            'access_type' => 'offline',
            'prompt' => 'consent',
            'state' => $state,
            'code_challenge' => rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '='),
            'code_challenge_method' => 'S256',
        ], '', '&', PHP_QUERY_RFC3986);

        return Inertia::location('https://accounts.google.com/o/oauth2/v2/auth?'.$query);
    }

    public function callback(Request $request, GoogleDriveClient $drive, AuditLogger $audit): RedirectResponse
    {
        try {
            $encrypted = $request->session()->pull('google_drive_authorization');
            if (! is_string($encrypted)) {
                throw new \RuntimeException('google_drive_authorization_invalid');
            }
            $pending = json_decode(Crypt::decryptString($encrypted), true, flags: JSON_THROW_ON_ERROR);
            if (! is_array($pending) || ! is_string($request->query('state')) || ! is_string($request->query('code'))
                || ! hash_equals((string) $pending['state'], (string) $request->query('state'))
                || $pending['user_id'] !== $request->user()->getAuthIdentifier()
                || time() - (int) $pending['created_at'] > 600) {
                throw new \RuntimeException('google_drive_authorization_invalid');
            }
            $data = $pending['data'];
            $refreshToken = $drive->exchange($data['client_id'], $data['client_secret'], (string) $request->query('code'), $pending['redirect'], $pending['verifier']);
            $config = [
                'client_id' => $data['client_id'],
                'client_secret' => $data['client_secret'],
                'refresh_token' => $refreshToken,
                'encryption_mode' => $data['encryption_mode'],
            ];
            $config[$data['encryption_mode'] === 'password' ? 'password' : 'recipient'] = $data[$data['encryption_mode'] === 'password' ? 'password' : 'recipient'];
            $destination = BackupDestination::query()->create([
                'type' => 'google_drive', 'name' => $data['name'], 'enabled' => true, 'config' => $config,
            ]);
            $audit->record('backup.destination_created', $destination, ['type' => 'google_drive']);

            return redirect()->route('data-protection.index')->with('success', __('netkeep.data_protection.destination_created'));
        } catch (\Throwable) {
            return redirect()->route('data-protection.index')->with('error', __('netkeep.data_protection.google_authorization_failed'));
        }
    }
}
