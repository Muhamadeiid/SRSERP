<?php

namespace App\Models;

use App\Services\TrackingNumber;
use Illuminate\Database\Eloquent\Model;

class IncomingGoodsInspection extends Model
{
    protected $table = 'incoming_goods_inspections';

    protected $fillable = [
        'igi_number',
        'po_id',
        'created_by',
        'date',
        'supplier_name',
        'delivery_note_no',
        'photos_notes',
        'photos',
        'status',
        'approval_status',
        'labels_applied_at',
        'supplier_delivery_counted_at',
    ];

    protected $casts = [
        'date'   => 'date',
        'photos' => 'array',
        'labels_applied_at' => 'datetime',
        'supplier_delivery_counted_at' => 'datetime',
    ];

    public function po()
    {
        return $this->belongsTo(PurchaseOrder::class);
    }

    public function creator()
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function items()
    {
        return $this->hasMany(IgiItem::class, 'igi_id')->orderBy('no');
    }

    public function approvals()
    {
        return $this->hasMany(IncomingGoodsInspectionApproval::class, 'igi_id')->orderBy('acted_at');
    }

    public static function generateNumber(?int $year = null): string
    {
        $year   = $year ?: (int) date('Y');
        $highest = static::where(fn ($query) => $query
            ->where('igi_number', 'like', "IGI-EG1-%-{$year}")
            ->orWhere('igi_number', 'like', "IGI-EG1-{$year}-%"))
            ->pluck('igi_number')
            ->map(fn (string $number) => TrackingNumber::parse($number, $year)['sequence'] ?? 0)
            ->max();

        return TrackingNumber::format('IGI', ($highest ?? 0) + 1, $year);
    }
}
