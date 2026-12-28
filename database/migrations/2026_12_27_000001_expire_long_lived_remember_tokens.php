<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * Earlier versions issued "remember me" cookies valid for 400 days. The token carries no
     * issue date, so clearing it is the only way to apply the new 30-day limit to them.
     */
    public function up(): void
    {
        DB::table('users')->whereNotNull('remember_token')->update(['remember_token' => null]);
    }

    public function down(): void
    {
        // Cleared tokens cannot be restored. Affected users sign in again.
    }
};
