<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('prfs', function (Blueprint $table) {
            $table->string('reapproval_return_status', 20)->nullable();
            $table->timestamp('igi_confirmed_at')->nullable();
            $table->foreignId('igi_confirmed_by')->nullable()->constrained('users')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('prfs', function (Blueprint $table) {
            $table->dropConstrainedForeignId('igi_confirmed_by');
            $table->dropColumn(['reapproval_return_status', 'igi_confirmed_at']);
        });
    }
};
