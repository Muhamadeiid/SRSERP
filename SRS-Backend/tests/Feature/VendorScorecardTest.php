<?php

namespace Tests\Feature;

use App\Models\IncomingGoodsInspection;
use App\Models\Prf;
use App\Models\ProcurementQuotation;
use App\Models\ProcurementSupplier;
use App\Models\PurchaseOrder;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class VendorScorecardTest extends TestCase
{
    use DatabaseTransactions;

    public function test_a_vendor_without_records_gets_no_scores(): void
    {
        Sanctum::actingAs($this->user('procurement'));
        $scores = $this->suggestion($this->supplier());
        $this->assertCount(10, $scores);
        $this->assertSame([null], array_values(array_unique(array_column($scores, 'score'))));

        Sanctum::actingAs($this->user('staff'));
        $this->getJson("/api/procurement/suppliers/{$this->supplier()->id}/evaluation-suggestion")->assertForbidden();
    }

    public function test_scores_follow_the_vendors_quotations_deliveries_and_inspections(): void
    {
        $user = $this->user('procurement');
        Sanctum::actingAs($user);
        $vendor = $this->supplier();
        $other = $this->supplier();
        $name = 'Test item ' . Str::random(8);
        // Answered in 9 days (target 7), 10% above the other vendor.
        $quote = $this->quote($vendor, $name, 110, today()->subDays(49), today()->subDays(40));
        $this->quote($other, $name, 100, today()->subDays(45), today()->subDays(44));

        // Due 7 days after dispatch, arrived 2 days late; one of two lines rejected.
        $po = PurchaseOrder::create([
            'prf_id' => $quote->prf_id, 'date' => today()->subDays(30), 'status' => 'completed', 'approval_status' => 'approved',
            'supplier_id' => $vendor->id, 'selected_quotation_id' => $quote->id, 'dispatched_at' => today()->subDays(30), 'created_by' => $user->id,
        ]);
        $igi = IncomingGoodsInspection::create([
            'igi_number' => 'IGI-T-' . Str::random(8), 'po_id' => $po->id, 'created_by' => $user->id,
            'date' => today()->subDays(21), 'status' => 'approved', 'approval_status' => 'approved',
        ]);
        foreach ([$name, 'Second line'] as $i => $line) {
            $igi->items()->create(['no' => $i + 1, 'description' => $line, 'qty_received' => 1, 'compliant_ehs' => true]);
        }
        \App\Models\ProcurementRejectedGood::create([
            'rejection_number' => 'RGF-T-' . Str::random(8), 'igi_id' => $igi->id, 'item_description' => 'Second line',
            'quantity_affected' => 1, 'rejecting_date' => today(), 'reason' => 'Damaged',
        ]);

        $scores = $this->suggestion($vendor);
        $this->assertSame(['c01' => 1, 'c02' => 1, 'c03' => 3, 'c06' => 3, 'c10' => 5], array_map(fn ($s) => $s['score'], array_filter($scores, fn ($s) => $s['source'] === 'records')));
        $this->assertStringContainsString('1 of 2', $scores['c03']['basis']);

        // An open PO past its due date counts as late.
        $po->update(['status' => 'issued']);
        $this->assertSame(1, $this->suggestion($vendor)['c02']['score']);
        // Inside the quoted lead time it is on time.
        $po->update(['status' => 'completed', 'dispatched_at' => today()->subDays(25)]);
        $this->assertSame(5, $this->suggestion($vendor)['c02']['score']);

        // Records from before the last evaluation are not counted twice.
        $vendor->update(['last_evaluated_at' => now()]);
        $scores = $this->suggestion($vendor);
        $this->assertNull($scores['c01']['score']);
        $this->assertNull($scores['c03']['score']);
    }

    public function test_missing_records_fall_back_to_the_last_evaluation_then_the_f01_assessment(): void
    {
        Sanctum::actingAs($this->user('procurement'));
        $vendor = $this->supplier();
        $url = "/api/procurement/suppliers/{$vendor->id}/evaluations";
        $vendor->update(['technical_support_available' => true, 'ehs_compliant' => true, 'successful_deliveries' => 2]);
        $scores = $this->suggestion($vendor);
        $this->assertSame([4, 'assessment'], [$scores['c08']['score'], $scores['c08']['source']]);
        $this->assertSame(2, $scores['c09']['score']);       // F01: no clear warranty terms
        $this->assertNull($scores['c03']['score']);          // nothing says anything about quality

        $ratings = array_fill_keys(array_keys($scores), 5);
        $this->postJson($url, ['ratings' => $ratings])->assertStatus(422);   // 3 transactions first
        $vendor->update(['successful_deliveries' => 3]);
        $number = $this->postJson($url, ['ratings' => $ratings])->assertCreated()->json('data.evaluation_number');
        $this->assertMatchesRegularExpression('/^VEF-EG1-\d{3}$/', $number);
        $this->assertGreaterThan(5, (int) substr($number, -3));

        // A typed number is kept, cannot repeat, and the next one follows it.
        $second = $this->supplier();
        $second->update(['successful_deliveries' => 3]);
        $other = "/api/procurement/suppliers/{$second->id}/evaluations";
        $this->postJson($other, ['ratings' => $ratings, 'evaluation_number' => $number])->assertStatus(422);
        $this->postJson($other, ['ratings' => $ratings, 'evaluation_number' => '12'])->assertStatus(422);
        $this->postJson($other, ['ratings' => $ratings, 'evaluation_number' => 'VEF-EG1-900'])->assertCreated()
            ->assertJsonPath('data.evaluation_number', 'VEF-EG1-900');
        $this->getJson("/api/procurement/suppliers/{$second->id}/evaluation-suggestion")->assertJsonPath('data.next_number', 'VEF-EG1-901');

        // Two on the same day: the later one is the current one.
        $second->update(['next_evaluation_at' => now()]);
        $this->postJson($other, ['ratings' => $ratings])->assertCreated()->assertJsonPath('data.evaluation_number', 'VEF-EG1-901');
        $this->assertSame('VEF-EG1-901', $second->fresh()->evaluations->first()->evaluation_number);

        $scores = $this->suggestion($vendor);
        $this->assertSame([5, 'last'], [$scores['c03']['score'], $scores['c03']['source']]);
        $this->postJson($url, ['ratings' => $ratings])->assertStatus(422);   // not due yet
    }

    public function test_a_po_counts_once_and_the_first_evaluation_is_announced_after_three(): void
    {
        $user = $this->user('procurement');
        $admin = $this->user('admin');
        Sanctum::actingAs($admin);
        $vendor = $this->supplier();
        $prf = Prf::create(['requested_by' => $user->id, 'date' => today(), 'status' => 'approved']);
        $due = fn () => \App\Models\Notification::where('user_id', $user->id)
            ->where('dedupe_key', 'like', "vendor-evaluation-{$vendor->id}-%")->pluck('dedupe_key')->all();

        // Three POs; the first arrives in two IGIs and still counts once.
        foreach ([2, 1, 1] as $n => $deliveries) {
            $po = PurchaseOrder::create([
                'prf_id' => $prf->id, 'date' => today(), 'status' => 'received', 'approval_status' => 'approved',
                'supplier_id' => $vendor->id, 'created_by' => $user->id,
            ]);
            $this->assertSame($n, (int) $vendor->fresh()->successful_deliveries);
            $this->artisan('procurement:dispatch-sop-reminders')->assertSuccessful();
            $this->assertSame([], $due());
            foreach (range(1, $deliveries) as $i) {
                $igi = IncomingGoodsInspection::create([
                    'igi_number' => 'IGI-T-' . Str::random(8), 'po_id' => $po->id, 'created_by' => $user->id, 'date' => today(),
                    'status' => 'draft', 'approval_status' => 'pending_management', 'labels_applied_at' => now(),
                ]);
                $this->postJson("/api/procurement/igis/{$igi->id}/decision", ['action' => 'approve'])->assertOk();
            }
        }
        $this->assertSame(3, (int) $vendor->fresh()->successful_deliveries);

        // Announced once, however often the daily reminder runs.
        $this->artisan('procurement:dispatch-sop-reminders')->assertSuccessful();
        $this->artisan('procurement:dispatch-sop-reminders')->assertSuccessful();
        $this->assertSame(["vendor-evaluation-{$vendor->id}-first"], $due());

        // Then every 6 months: reminded and open a week before, not earlier.
        $url = "/api/procurement/suppliers/{$vendor->id}/evaluations";
        $ratings = array_fill_keys(array_map(fn ($n) => sprintf('c%02d', $n), range(1, 10)), 5);
        $this->postJson($url, ['ratings' => $ratings])->assertCreated();
        $next = $vendor->fresh()->next_evaluation_at;
        $this->assertSame(now()->addMonthsNoOverflow(6)->toDateString(), $next->toDateString());

        $this->travelTo($next->copy()->subDays(10));
        $this->artisan('procurement:dispatch-sop-reminders')->assertSuccessful();
        $this->assertCount(1, $due());
        $this->postJson($url, ['ratings' => $ratings])->assertStatus(422);

        $this->travelTo($next->copy()->subDays(6));
        $this->artisan('procurement:dispatch-sop-reminders')->assertSuccessful();
        $this->assertContains("vendor-evaluation-{$vendor->id}-" . $next->format('Y-m-d'), $due());
        $this->postJson($url, ['ratings' => $ratings])->assertCreated();
    }

    private function suggestion(ProcurementSupplier $supplier): array
    {
        return $this->getJson("/api/procurement/suppliers/{$supplier->id}/evaluation-suggestion")->assertOk()->json('data.scores');
    }

    private function quote(ProcurementSupplier $supplier, string $item, float $price, $asked, $received): ProcurementQuotation
    {
        $prf = Prf::create(['requested_by' => $this->user('staff')->id, 'date' => $asked, 'status' => 'approved']);
        $line = $prf->items()->create(['sn' => 1, 'description' => $item, 'quantity' => 1, 'unit' => 'EA']);
        $quote = ProcurementQuotation::create([
            'prf_id' => $prf->id, 'supplier_id' => $supplier->id, 'requested_date' => $asked, 'received_date' => $received,
            'lead_time_days' => 7, 'price_before_vat' => $price,
        ]);
        $quote->items()->create(['prf_item_id' => $line->id, 'description' => $item, 'qty' => 1, 'unit' => 'EA', 'unit_price' => $price, 'total' => $price]);

        return $quote;
    }

    private function supplier(): ProcurementSupplier
    {
        return ProcurementSupplier::create(['supplier_number' => 'T-' . Str::random(10), 'company_name' => 'Test Vendor ' . Str::random(6), 'status' => 'approved']);
    }

    private function user(string $role): User
    {
        return User::create([
            'name' => 'Scorecard test', 'email' => 'score-' . Str::lower(Str::random(10)) . '@example.test',
            'password' => bcrypt('test-only'), 'role' => $role, 'department' => 'admin', 'is_active' => true,
        ]);
    }
}
