<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('device_history_links', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('primary_device_id')->constrained('devices')->cascadeOnDelete();
            $table->foreignId('archived_device_id')->unique()->constrained('devices')->cascadeOnDelete();
            $table->foreignId('inventory_source_id')->nullable()->constrained()->nullOnDelete();
            $table->string('external_id')->nullable();
            $table->timestamps();
        });

        $previous = DB::table('devices as d')
            ->join('inventory_source_links as l', function ($join): void {
                $join->on('l.inventory_source_id', '=', 'd.inventory_source_id')->on('l.external_id', '=', 'd.external_id');
            })->whereNotNull('d.deleted_at')->whereColumn('d.id', '!=', 'l.device_id')
            ->select('d.id', 'd.inventory_source_id', 'd.external_id', 'l.device_id')->get();
        foreach ($previous as $row) {
            DB::table('device_history_links')->insert([
                'primary_device_id' => $row->device_id, 'archived_device_id' => $row->id,
                'inventory_source_id' => $row->inventory_source_id, 'external_id' => $row->external_id,
                'created_at' => now(), 'updated_at' => now(),
            ]);
            DB::table('devices')->where('id', $row->id)->update(['external_id' => null]);
        }

        DB::table('audit_events')->where('action', 'integration.conflict_resolved')->orderBy('id')->chunkById(200, function ($events): void {
            foreach ($events as $event) {
                $metadata = json_decode((string) $event->metadata, true);
                $archivedId = (int) ($metadata['archived_device_id'] ?? 0);
                $archived = DB::table('devices')->where('id', $archivedId)->whereNotNull('deleted_at')->first();
                $primary = DB::table('devices')->where('id', $event->subject_id)->first();
                if (! $archived || ! $primary || $archived->id === $primary->id
                    || DB::table('device_history_links')->where('archived_device_id', $archived->id)->exists()) {
                    continue;
                }
                DB::table('device_history_links')->insert([
                    'primary_device_id' => $primary->id, 'archived_device_id' => $archived->id,
                    'inventory_source_id' => $archived->inventory_source_id, 'external_id' => $archived->external_id,
                    'created_at' => now(), 'updated_at' => now(),
                ]);
                DB::table('devices')->where('id', $archived->id)->update(['external_id' => null]);
            }
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('device_history_links');
    }
};
