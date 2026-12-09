<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class ProcurementQuotation extends Model
{
    protected $guarded = [];
    protected $casts = [
        'requested_date' => 'date', 'received_date' => 'date', 'expiry_date' => 'date', 'price_before_vat' => 'float',
        'vat' => 'float', 'technical_compliant' => 'boolean', 'ehs_compliant' => 'boolean', 'selected' => 'boolean',
        'available_quantity' => 'float', 'minimum_order_quantity' => 'float',
    ];
    public function supplier() { return $this->belongsTo(ProcurementSupplier::class, 'supplier_id'); }
    public function prf() { return $this->belongsTo(Prf::class); }
    public function items() { return $this->hasMany(ProcurementQuotationItem::class, 'quotation_id')->orderBy('id'); }
    public function purchaseOrders() { return $this->hasMany(PurchaseOrder::class, 'selected_quotation_id'); }
}
