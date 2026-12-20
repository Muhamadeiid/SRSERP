<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class ReleaseNoteReceiver extends Model
{
    protected $fillable = ['department', 'employee_id', 'name', 'title'];

    public function employee()
    {
        return $this->belongsTo(Employee::class);
    }
}
