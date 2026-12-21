<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('release_note_batches', function (Blueprint $table) {
            $table->id();
            $table->foreignId('release_note_id')->constrained('release_notes')->cascadeOnDelete();
            $table->unsignedInteger('batch_no');
            $table->string('status', 20)->default('pending');
            $table->foreignId('requested_by')->constrained('users');
            $table->foreignId('approved_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('approved_at')->nullable();
            $table->foreignId('released_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('released_at')->nullable();
            $table->foreignId('rejected_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('rejected_at')->nullable();
            $table->string('remark', 500)->nullable();
            $table->timestamps();
            $table->unique(['release_note_id', 'batch_no']);
        });

        Schema::table('release_note_items', function (Blueprint $table) {
            $table->foreignId('release_note_batch_id')->nullable()->constrained('release_note_batches')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('release_note_items', fn (Blueprint $table) => $table->dropConstrainedForeignId('release_note_batch_id'));
        Schema::dropIfExists('release_note_batches');
    }
};
