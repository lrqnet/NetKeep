<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('configuration_windows', function (Blueprint $table) {
            $table->id();
            $table->foreignId('device_id')->constrained()->cascadeOnDelete();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->string('ticket', 80);
            $table->timestamp('starts_at');
            $table->timestamp('ends_at');
            $table->timestamp('cancelled_at')->nullable();
            $table->timestamps();
            $table->index(['device_id', 'cancelled_at', 'starts_at', 'ends_at'], 'configuration_windows_device_time');
        });

        Schema::create('configuration_reviews', function (Blueprint $table) {
            $table->id();
            $table->foreignId('device_id')->constrained()->cascadeOnDelete();
            $table->string('git_commit', 40);
            $table->string('from_commit', 40)->nullable();
            $table->foreignId('configuration_window_id')->nullable()->constrained()->nullOnDelete();
            $table->boolean('outside_window')->nullable();
            $table->string('ticket', 80)->nullable();
            $table->foreignId('acknowledged_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('acknowledged_at')->nullable();
            $table->timestamps();
            $table->unique(['device_id', 'git_commit']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('configuration_reviews');
        Schema::dropIfExists('configuration_windows');
    }
};
