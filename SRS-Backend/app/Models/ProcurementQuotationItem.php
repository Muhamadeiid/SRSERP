<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class ProcurementQuotationItem extends Model
{
    protected $guarded = [];

    protected $casts = [
        'qty' => 'float',
        'unit_price' => 'float',
        'total' => 'float',
    ];

    public function quotation() { return $this->belongsTo(ProcurementQuotation::class, 'quotation_id'); }
    public function prfItem() { return $this->belongsTo(PrfItem::class, 'prf_item_id'); }
}
