<?php

use App\Http\Controllers\Api\V1\AuditController;
use Illuminate\Support\Facades\Route;

Route::get('/audit', [AuditController::class, 'index'])->middleware(['api.scope:audit:read'])->name('audit.index');
