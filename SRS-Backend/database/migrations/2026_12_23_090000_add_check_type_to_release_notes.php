<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('release_notes', function (Blueprint $table) {
            $table->string('check_type', 1)->nullable()->after('trainset_asset_name');
        });
    }

    public function down(): void
    {
        Schema::table('release_notes', function (Blueprint $table) {
            $table->dropColumn('check_type');
        });
    }
};
