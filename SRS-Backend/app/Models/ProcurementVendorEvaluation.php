<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class ProcurementVendorEvaluation extends Model
{
    protected $guarded = [];
    protected $casts = ['evaluation_date' => 'date', 'ratings' => 'array', 'percentage' => 'float'];
    /** VEF-EG1-005 was the last number used on paper; the system goes on from it. */
    private const LAST_PAPER_NUMBER = 5;

    /** Next number as written on the form (VEF-EG1-006). Call inside a transaction. */
    public static function nextNumber(): string
    {
        $last = static::where('evaluation_number', 'like', 'VEF-EG1-%')->lockForUpdate()->pluck('evaluation_number')
            ->map(fn ($number) => (int) substr($number, strlen('VEF-EG1-')))->push(self::LAST_PAPER_NUMBER)->max();

        return sprintf('VEF-EG1-%03d', $last + 1);
    }

    public function supplier() { return $this->belongsTo(ProcurementSupplier::class, 'supplier_id'); }
    public function preparer() { return $this->belongsTo(User::class, 'prepared_by'); }
}
