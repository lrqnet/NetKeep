<?php

use App\Http\Controllers\OAuth\ClientRegistrationController;
use App\Http\Controllers\OAuth\MetadataController;
use App\Http\Middleware\OAuth\ValidateAuthorizationRequest;
use Illuminate\Support\Facades\Route;
use Laravel\Passport\Http\Controllers\AccessTokenController;
use Laravel\Passport\Http\Controllers\ApproveAuthorizationController;
use Laravel\Passport\Http\Controllers\AuthorizationController;
use Laravel\Passport\Http\Controllers\DenyAuthorizationController;

Route::get('/.well-known/oauth-authorization-server', [MetadataController::class, 'authorizationServer'])
    ->name('oauth.metadata.authorization-server');
Route::get('/.well-known/oauth-authorization-server/{path}', [MetadataController::class, 'authorizationServer'])
    ->where('path', 'mcp')
    ->name('oauth.metadata.authorization-server.nested');
Route::get('/.well-known/oauth-protected-resource', [MetadataController::class, 'protectedResource'])
    ->name('oauth.metadata.protected-resource');
Route::get('/.well-known/oauth-protected-resource/{path}', [MetadataController::class, 'protectedResource'])
    ->where('path', 'mcp')
    ->name('oauth.metadata.protected-resource.nested');

Route::prefix('oauth')->name('passport.')->group(function (): void {
    Route::post('/token', [AccessTokenController::class, 'issueToken'])
        ->middleware('throttle:oauth-token')
        ->name('token');
    Route::post('/register', ClientRegistrationController::class)
        ->middleware('throttle:oauth-register')
        ->name('register');

    Route::middleware(['web', 'setup.complete'])->group(function (): void {
        Route::get('/authorize', [AuthorizationController::class, 'authorize'])
            ->middleware(ValidateAuthorizationRequest::class)
            ->name('authorizations.authorize');
        Route::middleware('auth')->group(function (): void {
            Route::post('/authorize', [ApproveAuthorizationController::class, 'approve'])->name('authorizations.approve');
            Route::delete('/authorize', [DenyAuthorizationController::class, 'deny'])->name('authorizations.deny');
        });
    });
});
