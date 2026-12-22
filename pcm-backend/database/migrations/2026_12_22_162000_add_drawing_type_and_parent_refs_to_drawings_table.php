<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('drawings', function (Blueprint $table) {
            $table->string('drawing_type', 24)->default('ISOMETRIC')->after('project_id')->index();
            $table->foreignId('pid_drawing_id')->nullable()->after('drawing_type')->constrained('drawings')->nullOnDelete();
            $table->foreignId('ga_drawing_id')->nullable()->after('pid_drawing_id')->constrained('drawings')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('drawings', function (Blueprint $table) {
            $table->dropConstrainedForeignId('ga_drawing_id');
            $table->dropConstrainedForeignId('pid_drawing_id');
            $table->dropIndex(['drawing_type']);
            $table->dropColumn('drawing_type');
        });
    }
};
