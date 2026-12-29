<?php

use Illuminate\Database\Migrations\Migration;

return new class extends Migration
{
    // Historical tracking numbers are immutable; generators support both formats.
    public function up(): void {}

    public function down(): void {}
};
