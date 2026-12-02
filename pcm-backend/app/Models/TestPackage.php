<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class TestPackage extends Model
{
    protected $fillable = [
        'project_id', 'pkg_no', 'system_name', 'line_no', 'test_kind', 'test_pressure_bar',
        'holding_time_min', 'schedule_date', 'status', 'punch_list_open', 'blinds',
        'blinds_installed', 'reinstated', 'department_id',
    ];

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class);
    }
}
