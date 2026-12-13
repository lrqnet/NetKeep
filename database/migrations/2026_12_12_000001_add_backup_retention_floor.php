<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('backup_destinations', function (Blueprint $table): void {
            $table->unsignedSmallInteger('minimum_copies')->default(0);
        });
        Schema::table('backup_archives', function (Blueprint $table): void {
            $table->index(['backup_destination_id', 'status', 'completed_at', 'id'], 'backups_completed_per_destination');
        });
    }

    public function down(): void
    {
        Schema::table('backup_archives', function (Blueprint $table): void {
            $table->dropIndex('backups_completed_per_destination');
        });
        Schema::table('backup_destinations', function (Blueprint $table): void {
            $table->dropColumn('minimum_copies');
        });
    }
};
