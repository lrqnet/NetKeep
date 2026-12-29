<?php

use App\Http\Controllers\Api\V1\CatalogController;
use Illuminate\Support\Facades\Route;

Route::get('/sites', [CatalogController::class, 'index'])->middleware(['api.scope:catalog:read'])->defaults('kind', 'site')->name('sites.index');
Route::get('/sites/{id}', [CatalogController::class, 'show'])->middleware(['api.scope:catalog:read'])->defaults('kind', 'site')->whereNumber('id')->name('sites.show');
Route::post('/sites', [CatalogController::class, 'store'])->middleware(['api.scope:catalog:write', 'throttle:api-write', 'api.idempotent'])->defaults('kind', 'site')->name('sites.store');
Route::patch('/sites/{id}', [CatalogController::class, 'update'])->middleware(['api.scope:catalog:write', 'throttle:api-write', 'api.idempotent'])->defaults('kind', 'site')->whereNumber('id')->name('sites.update');
Route::delete('/sites/{id}', [CatalogController::class, 'destroy'])->middleware(['api.scope:catalog:write', 'throttle:api-write', 'api.idempotent'])->defaults('kind', 'site')->whereNumber('id')->name('sites.destroy');
Route::get('/device-groups', [CatalogController::class, 'index'])->middleware(['api.scope:catalog:read'])->defaults('kind', 'group')->name('device-groups.index');
Route::get('/device-groups/{id}', [CatalogController::class, 'show'])->middleware(['api.scope:catalog:read'])->defaults('kind', 'group')->whereNumber('id')->name('device-groups.show');
Route::post('/device-groups', [CatalogController::class, 'store'])->middleware(['api.scope:catalog:write', 'throttle:api-write', 'api.idempotent'])->defaults('kind', 'group')->name('device-groups.store');
Route::patch('/device-groups/{id}', [CatalogController::class, 'update'])->middleware(['api.scope:catalog:write', 'throttle:api-write', 'api.idempotent'])->defaults('kind', 'group')->whereNumber('id')->name('device-groups.update');
Route::delete('/device-groups/{id}', [CatalogController::class, 'destroy'])->middleware(['api.scope:catalog:write', 'throttle:api-write', 'api.idempotent'])->defaults('kind', 'group')->whereNumber('id')->name('device-groups.destroy');
Route::get('/tags', [CatalogController::class, 'index'])->middleware(['api.scope:catalog:read'])->defaults('kind', 'tag')->name('tags.index');
Route::get('/tags/{id}', [CatalogController::class, 'show'])->middleware(['api.scope:catalog:read'])->defaults('kind', 'tag')->whereNumber('id')->name('tags.show');
Route::post('/tags', [CatalogController::class, 'store'])->middleware(['api.scope:catalog:write', 'throttle:api-write', 'api.idempotent'])->defaults('kind', 'tag')->name('tags.store');
Route::patch('/tags/{id}', [CatalogController::class, 'update'])->middleware(['api.scope:catalog:write', 'throttle:api-write', 'api.idempotent'])->defaults('kind', 'tag')->whereNumber('id')->name('tags.update');
Route::delete('/tags/{id}', [CatalogController::class, 'destroy'])->middleware(['api.scope:catalog:write', 'throttle:api-write', 'api.idempotent'])->defaults('kind', 'tag')->whereNumber('id')->name('tags.destroy');
