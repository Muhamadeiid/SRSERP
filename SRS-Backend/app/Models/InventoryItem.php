<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class InventoryItem extends Model
{
    public const CATEGORIES = ['Spare Part', 'Consumable'];

    protected $fillable = [
        'category', 'item_code', 'description', 'site_code',
        'hrc_part_no', 'supplier_part_no', 'unit', 'created_by', 'updated_by',
    ];
}
