<?php

namespace Tests\Feature;

use App\Models\IncomingGoodsInspection;
use App\Models\Prf;
use App\Models\PurchaseOrder;
use App\Models\User;
use App\Services\TrackingNumber;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Tests\TestCase;

class TrackingNumberTest extends TestCase
{
    use DatabaseTransactions;

    public function test_numbers_are_sequence_then_year_and_the_old_form_is_understood(): void
    {
        $this->assertSame('PRF-EG1-0225-2026', TrackingNumber::normalize('prf-eg1-2026-225'));
        $this->assertSame('PRF-EG1-0225-2026', TrackingNumber::normalize('PRF-EG1-0225-2026'));
        $this->assertSame('POF-EG1-0001-2026-VOID-7', TrackingNumber::normalize('POF-EG1-2026-0001-VOID-7'));
        $this->assertSame('Free text', TrackingNumber::normalize(' Free text '));
    }

    public function test_the_year_last_migrations_leave_issued_numbers_alone(): void
    {
        $user = User::create([
            'name' => 'Numbers', 'email' => 'numbers-' . Str::lower(Str::random(10)) . '@example.test',
            'password' => bcrypt('test-only'), 'role' => 'staff', 'department' => 'maintenance', 'is_active' => true,
        ]);
        $prf = Prf::create(['prf_number' => 'PRF-EG1-2095-0225', 'requested_by' => $user->id, 'date' => '2095-01-01', 'status' => 'approved']);
        $po = PurchaseOrder::create(['prf_id' => $prf->id, 'po_number' => 'POF-EG1-2095-0001', 'date' => '2095-01-02', 'status' => 'draft', 'created_by' => $user->id]);
        $igi = IncomingGoodsInspection::create(['igi_number' => 'IGI-EG1-2095-0004', 'po_id' => $po->id, 'date' => '2095-01-03', 'created_by' => $user->id]);

        foreach (['2026_12_28_110000_put_year_last_in_prf_and_po_numbers', '2026_12_28_120000_put_year_last_in_igi_numbers'] as $name) {
            (require database_path("migrations/{$name}.php"))->up();
        }
        $this->assertSame('PRF-EG1-2095-0225', $prf->fresh()->prf_number);
        $this->assertSame('POF-EG1-2095-0001', $po->fresh()->po_number);
        $this->assertSame('IGI-EG1-2095-0004', $igi->fresh()->igi_number);

        // New numbers have the year last and carry on from the old ones.
        $this->assertSame('PRF-EG1-0226-2095', Prf::generateNumber(2095));
        $this->assertSame('POF-EG1-0002-2095', PurchaseOrder::generateNumber(2095));
        $this->assertSame('IGI-EG1-0005-2095', IncomingGoodsInspection::generateNumber(2095));
    }
}
