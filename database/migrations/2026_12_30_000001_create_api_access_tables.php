<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('personal_access_tokens', function (Blueprint $table): void {
            $table->id();
            $table->morphs('tokenable');
            $table->text('name');
            $table->string('token', 64)->unique();
            $table->text('abilities')->nullable();
            $table->json('allowed_cidrs')->nullable();
            $table->timestamp('last_used_at')->nullable();
            $table->string('last_used_ip', 45)->nullable();
            $table->timestamp('expires_at')->index();
            $table->timestamps();
        });

        Schema::table('audit_events', function (Blueprint $table): void {
            $table->string('origin', 16)->default('web')->index();
            $table->unsignedBigInteger('api_token_id')->nullable()->index();
            $table->string('oauth_client_id', 100)->nullable()->index();
        });

        Schema::create('api_approval_requests', function (Blueprint $table): void {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('action', 64);
            $table->nullableMorphs('subject');
            $table->text('payload');
            $table->string('reason', 500)->nullable();
            $table->string('status', 16)->default('pending')->index();
            $table->foreignId('requested_by_id')->constrained('users')->cascadeOnDelete();
            $table->string('origin', 16);
            $table->unsignedBigInteger('api_token_id')->nullable();
            $table->string('oauth_client_id', 100)->nullable();
            $table->string('ip_address', 45)->nullable();
            $table->foreignId('decided_by_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('decided_at')->nullable();
            $table->timestamp('executed_at')->nullable();
            $table->json('result')->nullable();
            $table->timestamp('expires_at')->index();
            $table->timestamps();
        });

        Schema::create('api_idempotency_keys', function (Blueprint $table): void {
            $table->id();
            $table->string('scope', 64);
            $table->string('key_hash', 64);
            $table->string('request_hash', 64);
            $table->unsignedSmallInteger('status');
            $table->longText('body');
            $table->timestamp('expires_at')->index();
            $table->timestamps();
            $table->unique(['scope', 'key_hash']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('api_idempotency_keys');
        Schema::dropIfExists('api_approval_requests');
        Schema::table('audit_events', function (Blueprint $table): void {
            $table->dropColumn(['origin', 'api_token_id', 'oauth_client_id']);
        });
        Schema::dropIfExists('personal_access_tokens');
    }
};
