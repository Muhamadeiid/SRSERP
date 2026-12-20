<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('release_note_receivers', function (Blueprint $table) {
            $table->id();
            $table->string('department', 2);
            $table->foreignId('employee_id')->nullable()->constrained('employees')->nullOnDelete();
            $table->string('name');
            $table->string('title')->nullable();
            $table->timestamps();
            $table->index('department');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('release_note_receivers');
    }
};
