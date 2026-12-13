<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('backup_runs', function (Blueprint $table): void {
            $table->index(['changed', 'finished_at', 'device_id'], 'backup_runs_recent_changes');
        });
        Schema::table('collection_runs', function (Blueprint $table): void {
            $table->index(['trigger', 'finished_at', 'id'], 'collection_runs_recent_sample');
        });
    }

    public function down(): void
    {
        Schema::table('collection_runs', function (Blueprint $table): void {
            $table->dropIndex('collection_runs_recent_sample');
        });
        Schema::table('backup_runs', function (Blueprint $table): void {
            $table->dropIndex('backup_runs_recent_changes');
        });
    }
};
