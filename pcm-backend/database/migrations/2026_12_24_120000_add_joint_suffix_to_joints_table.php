<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Mendukung sisipan nomor joint berhuruf (mis. J-04A, J-04B) tanpa
     * bertabrakan dengan joint induk (J-04) pada unique identitas joint.
     */
    public function up(): void
    {
        Schema::table('joints', function (Blueprint $table) {
            $table->string('joint_suffix', 16)->default('')->after('seq');
        });

        Schema::table('joints', function (Blueprint $table) {
            $table->unique(
                ['project_id', 'drawing_no', 'drawing_ref', 'spool_key', 'seq', 'joint_suffix'],
                'joints_identity_sheet_unique_v2'
            );
        });
        Schema::table('joints', function (Blueprint $table) {
            $table->dropUnique('joints_identity_sheet_unique');
        });
        Schema::table('joints', function (Blueprint $table) {
            $table->renameIndex('joints_identity_sheet_unique_v2', 'joints_identity_sheet_unique');
        });
    }

    public function down(): void
    {
        Schema::table('joints', function (Blueprint $table) {
            $table->unique(
                ['project_id', 'drawing_no', 'drawing_ref', 'spool_key', 'seq'],
                'joints_identity_sheet_unique_old'
            );
        });
        Schema::table('joints', function (Blueprint $table) {
            $table->dropUnique('joints_identity_sheet_unique');
            $table->renameIndex('joints_identity_sheet_unique_old', 'joints_identity_sheet_unique');
            $table->dropColumn('joint_suffix');
        });
    }
};
