<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('inventory_source_links', function (Blueprint $table) {
            $table->id();
            $table->foreignId('inventory_source_id')->constrained()->cascadeOnDelete();
            $table->string('external_id');
            $table->foreignId('device_id')->constrained()->cascadeOnDelete();
            $table->string('matched_ip', 45);
            $table->timestamps();
            $table->unique(['inventory_source_id', 'external_id']);
            $table->unique(['inventory_source_id', 'device_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('inventory_source_links');
    }
};
