<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class HseLog extends Model
{
    protected $fillable = [
        'project_id', 'log_date', 'kind', 'description', 'action_taken', 'status', 'department_id',
    ];

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class);
    }
}
