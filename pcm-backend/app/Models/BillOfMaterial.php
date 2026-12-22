<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class BillOfMaterial extends Model
{
    protected $fillable = [
        'needs_review',
        'iso_material_key',
        'project_id',
        'drawing_id',
        'material_standard_id',
        'fitting_catalog_id',
        'spool_no',
        'item_no',
        'component_type',
        'description',
        'size',
        'rating_sch',
        'class',
        'material_spec',
        'qty',
        'unit',
        'od_mm',
        'wall_mm',
        'weight_kg',
        'unit',
        'unit_price',
        'total_price',
        'tag_number',
        'department_id',
        'source',
    ];

    protected function casts(): array
    {
        return [
            'needs_review' => 'boolean',            'od_mm' => 'decimal:2',
            'wall_mm' => 'decimal:2',
            'weight_kg' => 'decimal:2',
            'unit_price' => 'decimal:2',
            'total_price' => 'decimal:2',
        ];
    }

    protected static function booted(): void
    {
        static::creating(function (BillOfMaterial $bom) {
            if (empty($bom->item_no)) {
                $max = BillOfMaterial::where('drawing_id', $bom->drawing_id)
                    ->pluck('item_no')
                    ->map(fn ($value): int => (int) $value)
                    ->max();
                $bom->item_no = (string) (($max ?? 0) + 1);
            }
            if (empty($bom->description)) {
                $bom->description = trim(($bom->component_type ?? 'Component').' '.($bom->size ?? '').' '.($bom->rating_sch ?? ''));
            }
        });

        // Total harga selalu hasil hitung server dari qty x harga satuan.
        static::saving(function (BillOfMaterial $bom) {
            if ($bom->unit_price !== null) {
                $bom->total_price = round(((float) $bom->qty) * ((float) $bom->unit_price), 2);
            }
        });
    }

    public function drawing(): BelongsTo
    {
        return $this->belongsTo(Drawing::class);
    }

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class);
    }

    public function materialStandard(): BelongsTo
    {
        return $this->belongsTo(MaterialStandard::class);
    }

    public function fittingCatalog(): BelongsTo
    {
        return $this->belongsTo(FittingCatalog::class);
    }

    public function issuings(): HasMany
    {
        return $this->hasMany(MaterialIssuing::class, 'bom_id');
    }

    /** Issuing yang masih berlaku; yang sudah dibatalkan tidak mengunci BOM. */
    public function activeIssuings(): HasMany
    {
        return $this->issuings()->where('status', '!=', 'CANCELLED');
    }
}
