<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class HseLog extends Model
{
    protected $fillable = [
        'project_id', 'log_no', 'log_date', 'kind', 'location', 'description',
        'action_taken', 'status', 'severity', 'is_lti', 'pic', 'due_date', 'photo_path',
        'department_id', 'created_by',
    ];

    protected $casts = [
        'log_date' => 'date',
        'is_lti' => 'boolean',
        'due_date' => 'date',
    ];

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class);
    }
}
