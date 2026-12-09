<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Joint baru selalu lahir PLANNED (S-11). Default lama FITUP_OK membuat
     * insert yang lupa mengisi status langsung melompati tahap material.
     */
    public function up(): void
    {
        Schema::table('joints', function (Blueprint $table) {
            $table->string('status')->default('PLANNED')->change();
        });
    }

    public function down(): void
    {
        Schema::table('joints', function (Blueprint $table) {
            $table->string('status')->default('FITUP_OK')->change();
        });
    }
};
