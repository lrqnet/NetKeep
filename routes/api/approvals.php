<?php

use App\Http\Controllers\Api\V1\ApprovalController;
use Illuminate\Support\Facades\Route;

Route::middleware('api.scope:approvals:read')->group(function (): void {
    Route::get('/approvals', [ApprovalController::class, 'index'])->name('approvals.index');
    Route::get('/approvals/{approval}', [ApprovalController::class, 'show'])->name('approvals.show');
});
