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

    public function test_the_migration_reorders_every_saved_number_and_can_be_undone(): void
    {
        $user = User::create([
            'name' => 'Numbers', 'email' => 'numbers-' . Str::lower(Str::random(10)) . '@example.test',
            'password' => bcrypt('test-only'), 'role' => 'staff', 'department' => 'maintenance', 'is_active' => true,
        ]);
        $prf = fn (string $number, array $more = []) => Prf::create(['prf_number' => $number, 'requested_by' => $user->id, 'date' => '2095-01-01', 'status' => 'approved'] + $more);
        $live = $prf('PRF-EG1-2095-0225');
        $void = $prf('PRF-EG1-2095-0226-VOID');
        $deleted = $prf('DELETED-9-PRF-EG1-2095-0227', ['deleted_prf_number' => 'PRF-EG1-2095-0227']);
        $done = $prf('PRF-EG1-0228-2095');
        $po = PurchaseOrder::create(['prf_id' => $live->id, 'po_number' => 'POF-EG1-2095-0001', 'date' => '2095-01-02', 'status' => 'draft', 'created_by' => $user->id]);
        $gone = PurchaseOrder::create(['prf_id' => $live->id, 'po_number' => 'POF-EG1-2095-0002-VOID-5', 'date' => '2095-01-02', 'status' => 'cancelled', 'created_by' => $user->id]);

        $migration = require database_path('migrations/2026_12_28_110000_put_year_last_in_prf_and_po_numbers.php');
        $migration->up();
        $migration->up(); // running it again changes nothing

        $this->assertSame('PRF-EG1-0225-2095', $live->fresh()->prf_number);
        $this->assertSame('PRF-EG1-0226-2095-VOID', $void->fresh()->prf_number);
        $this->assertSame('DELETED-9-PRF-EG1-0227-2095', $deleted->fresh()->prf_number);
        $this->assertSame('PRF-EG1-0227-2095', $deleted->fresh()->deleted_prf_number);
        $this->assertSame('PRF-EG1-0228-2095', $done->fresh()->prf_number);
        $this->assertSame('POF-EG1-0001-2095', $po->fresh()->po_number);
        $this->assertSame('POF-EG1-0002-2095-VOID-5', $gone->fresh()->po_number);

        $igi = IncomingGoodsInspection::create(['igi_number' => 'IGI-EG1-2095-0004', 'po_id' => $po->id, 'date' => '2095-01-03', 'created_by' => $user->id]);
        $igiMigration = require database_path('migrations/2026_12_28_120000_put_year_last_in_igi_numbers.php');
        $igiMigration->up();
        $igiMigration->up();
        $this->assertSame('IGI-EG1-0004-2095', $igi->fresh()->igi_number);
        $this->assertSame('IGI-EG1-0005-2095', IncomingGoodsInspection::generateNumber(2095));
        $igiMigration->down();
        $this->assertSame('IGI-EG1-2095-0004', $igi->fresh()->igi_number);

        // Numbering carries on from the converted numbers; a cancelled PO number is used again.
        $this->assertSame('PRF-EG1-0229-2095', Prf::generateNumber(2095));
        $this->assertSame('POF-EG1-0002-2095', PurchaseOrder::generateNumber(2095));

        $migration->down();
        $this->assertSame('PRF-EG1-2095-0225', $live->fresh()->prf_number);
        $this->assertSame('POF-EG1-2095-0002-VOID-5', $gone->fresh()->po_number);
    }
}
