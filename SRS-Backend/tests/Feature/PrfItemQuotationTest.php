<?php

namespace Tests\Feature;

use App\Models\Prf;
use App\Models\PrfItem;
use App\Models\ProcurementSupplier;
use App\Models\PurchaseOrder;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PrfItemQuotationTest extends TestCase
{
    use DatabaseTransactions;

    public function test_supplier_summary_omits_evaluations_and_signatures(): void
    {
        $supplier = $this->supplier();
        Sanctum::actingAs($this->user('admin'));

        $response = $this->getJson('/api/procurement/suppliers?summary=1')->assertOk();
        $row = collect($response->json('data'))->firstWhere('id', $supplier->id);

        $this->assertSame($supplier->company_name, $row['company_name']);
        $this->assertArrayNotHasKey('evaluations', $row);
        $this->assertArrayNotHasKey('preparer', $row);
    }

    public function test_prf_summary_returns_item_count_without_item_and_approval_payloads(): void
    {
        [$prf] = $this->prfWithItems(2);
        Sanctum::actingAs($this->user('admin'));

        $row = collect($this->getJson('/api/procurement/prfs?summary=1')->assertOk()->json('data'))
            ->firstWhere('id', $prf->id);
        $this->assertSame(2, $row['items_count']);
        $this->assertArrayNotHasKey('items', $row);
        $this->assertSame([], $row['approvals']);
    }

    public function test_control_log_can_be_paged_without_losing_po_rows(): void
    {
        [$prf] = $this->prfWithItems(1);
        Sanctum::actingAs($this->user('admin'));

        $response = $this->getJson('/api/procurement/control-log?per_page=50&summary=1&search='.$prf->prf_number)
            ->assertOk();
        $this->assertSame($prf->prf_number, $response->json('data.0.prf_number'));
        $this->assertNull($response->json('data.0.delivered_items'));
        $this->assertSame(1, $response->json('pagination.current_page'));
    }

    public function test_a_prf_split_across_quotations_gets_one_po_each_and_completes_when_every_item_is_on_a_po(): void
    {
        [$prf, $items] = $this->prfWithItems(3);
        $supplierA = $this->supplier();
        $supplierB = $this->supplier();
        Sanctum::actingAs($this->user('admin'));

        // First quotation: items 1 and 2 only.
        $q1 = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplierA->id,
            'received_date' => now()->toDateString(),
            'expiry_date' => now()->addMonth()->toDateString(),
            'delivery_time' => '2 weeks',
            'items' => [
                ['prf_item_id' => $items[0]->id, 'unit_price' => 10],
                ['prf_item_id' => $items[1]->id, 'unit_price' => 2.5],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.price_before_vat', 25) // 2*10 + 2*2.5
            ->assertJsonPath('data.supplier_address', 'Cairo')
            ->assertJsonPath('prf_status', 'approved')
            ->json('data');
        $this->assertCount(2, $q1['items']);

        // An item cannot be quoted twice.
        $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplierB->id,
            'received_date' => now()->toDateString(),
            'items' => [['prf_item_id' => $items[1]->id, 'unit_price' => 1]],
        ])->assertStatus(422);

        // Every item quoted: still Approved until every item is on a PO.
        $q2 = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplierB->id,
            'received_date' => now()->toDateString(),
            'items' => [['prf_item_id' => $items[2]->id, 'unit_price' => 7]],
        ])->assertCreated()->assertJsonPath('prf_status', 'approved')->json('data');

        // Each quotation becomes its own PO; the last one completes the PRF.
        Sanctum::actingAs($this->user('admin'));
        $po1 = $this->postJson('/api/procurement/pos', $this->poPayload($prf, $q1))->assertCreated()->json('data');
        $this->assertSame('approved', $prf->fresh()->status);
        $po2 = $this->postJson('/api/procurement/pos', $this->poPayload($prf, $q2))->assertCreated()->json('data');
        $this->assertSame('completed', $prf->fresh()->status);
        // No number before the last approval, and it cannot be typed.
        $this->assertNull($po1['po_number']);
        $this->assertNull($po2['po_number']);
        $this->putJson("/api/procurement/pos/{$po1['id']}", ['po_number' => 'POF-EG1-0900-2026'])->assertStatus(422);
        $this->postJson('/api/procurement/pos', ['po_number' => 'POF-EG1-0900-2026'] + $this->poPayload($prf, $q1))->assertStatus(422);
        $this->assertCount(2, $po1['items']);
        $this->assertCount(1, $po2['items']);

        // Not a second PO for the same quotation, and not another quotation's items.
        $this->postJson('/api/procurement/pos', $this->poPayload($prf, $q1))->assertStatus(422);
        $wrong = $this->poPayload($prf, $q2);
        $wrong['items'][0]['prf_item_id'] = $items[0]->id;
        $this->postJson('/api/procurement/pos', $wrong)->assertStatus(422);

        // A quotation with a PO cannot be removed.
        Sanctum::actingAs($this->user('admin'));
        $this->deleteJson("/api/procurement/prfs/{$prf->id}/quotations/{$q1['id']}")->assertStatus(422);

        // The control log has one row per PO.
        $rows = collect($this->getJson('/api/procurement/control-log')->assertOk()->json('data'))->where('prf_id', $prf->id);
        $this->assertCount(2, $rows);
    }

    public function test_a_quotation_without_a_po_can_be_removed_and_the_prf_stays_approved(): void
    {
        [$prf, $items] = $this->prfWithItems(1);
        Sanctum::actingAs($this->user('admin'));

        $q = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $this->supplier()->id,
            'received_date' => now()->toDateString(),
            'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 5]],
        ])->assertCreated()->assertJsonPath('prf_status', 'approved')->json('data');

        $this->deleteJson("/api/procurement/prfs/{$prf->id}/quotations/{$q['id']}")
            ->assertOk()->assertJsonPath('prf_status', 'approved');
        $this->assertNull($prf->fresh()->completed_at);
    }

    public function test_quotations_need_an_approved_prf_and_procurement(): void
    {
        [$prf, $items] = $this->prfWithItems(1, 'pending_depot');
        $payload = [
            'supplier_id' => $this->supplier()->id,
            'received_date' => now()->toDateString(),
            'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 5]],
        ];

        Sanctum::actingAs($this->user('admin'));
        $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", $payload)->assertStatus(422);

        $prf->update(['status' => 'approved']);
        Sanctum::actingAs($this->user('staff'));
        $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", $payload)->assertForbidden();
    }

    public function test_procurement_and_the_depot_manager_quote_and_create_the_po_and_the_igi(): void
    {
        foreach (['procurement', 'depot_manager'] as $role) {
            [$prf, $items] = $this->prfWithItems(1);
            $supplier = $this->supplier();
            Sanctum::actingAs($this->user($role));

            $quote = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
                'supplier_id' => $supplier->id,
                'received_date' => now()->toDateString(),
                'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 5]],
            ])->assertCreated()->json('data');
            $po = $this->postJson('/api/procurement/pos', $this->poPayload($prf, $quote))->assertCreated()->json('data');
            $this->postJson("/api/procurement/pos/{$po['id']}/submit-approval")->assertOk();

            PurchaseOrder::whereKey($po['id'])->update(['status' => 'received', 'approval_status' => 'approved']);
            $igi = $this->postJson('/api/procurement/igis', [
                'po_id' => $po['id'],
                'date' => now()->toDateString(),
                'items' => [['po_item_id' => $po['items'][0]['id'], 'description' => 'Item', 'qty_received' => 1]],
            ])->assertCreated()->json('data');
            $this->putJson("/api/procurement/igis/{$igi['id']}", ['delivery_note_no' => 'DN-1'])->assertOk();
        }
    }

    public function test_other_roles_still_cannot_quote_or_create_a_po(): void
    {
        [$prf, $items] = $this->prfWithItems(1);
        $supplier = $this->supplier();
        foreach (['material_controller', 'ehs', 'staff'] as $role) {
            Sanctum::actingAs($this->user($role));
            $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
                'supplier_id' => $supplier->id,
                'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 5]],
            ])->assertForbidden();
            $this->postJson('/api/procurement/pos', ['prf_id' => $prf->id])->assertForbidden();
        }
    }

    public function test_po_and_igi_master_lists_load_without_signatures(): void
    {
        [$prf, $items] = $this->prfWithItems(1);
        $supplier = $this->supplier();
        Sanctum::actingAs($this->user('admin'));
        $q = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplier->id,
            'received_date' => now()->toDateString(),
            'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 10]],
        ])->assertCreated()->json('data');
        $po = $this->postJson('/api/procurement/pos', $this->poPayload($prf, $q))->assertCreated()->json('data');

        $summary = collect($this->getJson('/api/procurement/pos?summary=1')->assertOk()->json('data'))
            ->firstWhere('id', $po['id']);
        $this->assertSame($po['po_number'], $summary['po_number']);
        $this->assertSame(2.0, (float) $summary['remaining_qty']);
        $this->assertArrayNotHasKey('approvals', $summary);
        $this->assertArrayNotHasKey('selected_quotation', $summary);

        // The Depot Manager can read the PO Master List.
        Sanctum::actingAs($this->user('depot_manager'));
        $row = $this->getJson('/api/procurement/pos?list=1')->assertOk()->json('data.0');
        $this->assertSame($po['po_number'], $row['po_number']);
        $this->assertSame($supplier->company_name, $row['selected_quotation']['supplier']['company_name']);
        $this->assertArrayNotHasKey('approvals', $row);
        $this->assertNotEmpty($row['items']);

        $this->getJson('/api/procurement/igis?list=1')->assertOk()->assertJsonPath('data', []);
        $this->putJson("/api/procurement/pos/{$po['id']}", ['status' => 'cancelled'])->assertForbidden();
    }

    public function test_cancelling_a_po_keeps_the_prf_and_gives_its_number_to_the_next_po(): void
    {
        [$prf, $items] = $this->prfWithItems(2);
        $supplier = $this->supplier();
        Sanctum::actingAs($this->user('admin'));
        $quote = fn (array $lines) => $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplier->id,
            'received_date' => now()->toDateString(),
            'items' => $lines,
        ])->assertCreated()->json('data');

        $q1 = $quote([['prf_item_id' => $items[0]->id, 'unit_price' => 10]]);
        $q2 = $quote([['prf_item_id' => $items[1]->id, 'unit_price' => 4]]);
        $po1 = $this->postJson('/api/procurement/pos', $this->poPayload($prf, $q1))->assertCreated()->json('data');
        $po2 = $this->postJson('/api/procurement/pos', $this->poPayload($prf, $q2))->assertCreated()->json('data');
        $seq = fn (string $number) => \App\Services\TrackingNumber::parse($number)['sequence'];
        // Numbers follow the approvals, whichever PO was created first.
        $second = $this->approve($po2);
        $first = $this->approve($po1);
        $this->assertSame($seq($second) + 1, $seq($first));
        [$po1, $po2] = [['po_number' => $second] + $po2, ['po_number' => $first] + $po1];
        [$q1, $q2, $items] = [$q2, $q1, [$items[1], $items[0]]];

        $this->assertSame('completed', $prf->fresh()->status);

        // Cancelling PO 1 cancels only that PO; item 1 has no PO now, so the
        // PRF goes back to Approved (not cancelled), and PO 2 is untouched.
        $this->putJson("/api/procurement/pos/{$po1['id']}", ['status' => 'cancelled'])
            ->assertOk()->assertJsonPath('data.po_number', $po1['po_number'] . '-VOID');
        $this->assertSame('approved', $prf->fresh()->status);
        $this->assertStringNotContainsString('VOID', $prf->fresh()->prf_number);
        $this->assertSame($po2['po_number'], \App\Models\PurchaseOrder::find($po2['id'])->po_number);

        // The wrong quotation can be removed and redone with another item...
        $this->deleteJson("/api/procurement/prfs/{$prf->id}/quotations/{$q1['id']}")->assertOk();
        $this->assertSame('approved', $prf->fresh()->status);
        $q1b = $quote([['prf_item_id' => $items[0]->id, 'unit_price' => 9]]);

        // ...and its new PO takes the released number back.
        $redo = $this->postJson('/api/procurement/pos', $this->poPayload($prf, $q1b))->assertCreated()->json('data');
        $this->assertSame($po1['po_number'], $this->approve($redo));

        // Cancelling the same number twice keeps both cancelled rows unique.
        $this->putJson("/api/procurement/pos/{$redo['id']}", ['status' => 'cancelled'])
            ->assertOk()->assertJsonPath('data.po_number', $po1['po_number'] . "-VOID-{$redo['id']}");
        $again = $this->postJson('/api/procurement/pos', $this->poPayload($prf, $q1b))->assertCreated()->json('data');
        $this->assertSame($po1['po_number'], $this->approve($again));
        $this->assertSame($seq($po2['po_number']) + 1, $seq(\App\Models\PurchaseOrder::generateNumber()));
    }

    public function test_a_whole_prf_po_can_be_cancelled_and_created_again(): void
    {
        [$prf, $items] = $this->prfWithItems(1);
        Sanctum::actingAs($this->user('admin'));
        $payload = ['prf_id' => $prf->id, 'items' => [[
            'prf_item_id' => $items[0]->id, 'item_description' => 'Item 1', 'qty' => 2, 'unit_price' => 5,
        ]]];

        $first = $this->postJson('/api/procurement/pos', $payload)->assertCreated()->json('data');
        $this->postJson('/api/procurement/pos', $payload)->assertStatus(422);
        // Cancelled before approval: there is no number to void.
        $this->putJson("/api/procurement/pos/{$first['id']}", ['status' => 'cancelled'])->assertOk()->assertJsonPath('data.po_number', null);
        $this->assertSame('approved', $prf->fresh()->status);

        $second = $this->postJson('/api/procurement/pos', $payload)->assertCreated()->json('data');
        $this->getJson("/api/procurement/prfs/{$prf->id}")->assertOk()->assertJsonPath('data.purchase_order.id', $second['id']);
    }

    public function test_po_adds_fixed_fourteen_percent_vat_and_deducts_the_chosen_withholding_tax(): void
    {
        [$prf, $items] = $this->prfWithItems(1);
        Sanctum::actingAs($this->user('admin'));
        $item = ['prf_item_id' => $items[0]->id, 'item_description' => 'Item 1', 'qty' => 4, 'unit_price' => 250];

        // Always 14% VAT, no withholding.
        $po = $this->postJson('/api/procurement/pos', ['prf_id' => $prf->id, 'items' => [$item]])->assertCreated()->json('data');
        $this->assertEquals(14, $po['vat_rate']);
        $this->assertEquals(140, $po['tax']);
        $this->assertSame('none', $po['withholding_type']);
        $this->assertEquals(0, $po['withholding_tax']);
        $this->assertFalse($po['withholding_tax_additive']);

        // Supplies 1% withholding is deducted from the subtotal; VAT stays.
        $po = $this->putJson("/api/procurement/pos/{$po['id']}", ['withholding_type' => 'supplies'])->assertOk()->json('data');
        $this->assertEquals(140, $po['tax']);
        $this->assertEquals(1, $po['withholding_rate']);
        $this->assertEquals(10, $po['withholding_tax']);

        // VAT cannot be switched off.
        $this->putJson("/api/procurement/pos/{$po['id']}", ['vat_rate' => 0])->assertStatus(422);
        // A PO made without VAT before the rule keeps its total until VAT is applied.
        PurchaseOrder::whereKey($po['id'])->update(['vat_rate' => 0, 'tax' => 0]);
        $po = $this->putJson("/api/procurement/pos/{$po['id']}", ['withholding_type' => 'services'])->assertOk()->json('data');
        $this->assertEquals(0, $po['tax']);
        $this->assertEquals(30, $po['withholding_tax']);

        // Changing items recomputes both amounts.
        $po = $this->putJson("/api/procurement/pos/{$po['id']}", ['vat_rate' => 14, 'items' => [['qty' => 2] + $item]])->assertOk()->json('data');
        $this->assertEquals(70, $po['tax']);
        $this->assertEquals(15, $po['withholding_tax']);

        // Only the listed rates are accepted.
        $this->putJson("/api/procurement/pos/{$po['id']}", ['vat_rate' => 10])->assertStatus(422);
        $this->putJson("/api/procurement/pos/{$po['id']}", ['withholding_type' => 'other'])->assertStatus(422);
    }

    public function test_changing_a_draft_po_quotation_updates_its_vendor_snapshot(): void
    {
        [$prf, $items] = $this->prfWithItems(1);
        $supplierA = $this->supplier();
        $supplierB = $this->supplier();
        Sanctum::actingAs($this->user('admin'));

        $quoteA = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplierA->id,
            'price_before_vat' => 10,
            'technical_compliant' => true,
            'ehs_compliant' => true,
        ])->assertCreated()->json('data');
        $quoteB = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplierB->id,
            'price_before_vat' => 12,
            'technical_compliant' => true,
            'ehs_compliant' => true,
        ])->assertCreated()->json('data');
        $po = $this->postJson('/api/procurement/pos', [
            'prf_id' => $prf->id,
            'selected_quotation_id' => $quoteA['id'],
            'items' => [[
                'prf_item_id' => $items[0]->id, 'item_description' => 'Item 1',
                'qty' => 2, 'unit_price' => 5,
            ]],
        ])->assertCreated()->json('data');

        $this->putJson("/api/procurement/pos/{$po['id']}", [
            'selected_quotation_id' => $quoteB['id'],
        ])->assertOk()
            ->assertJsonPath('data.selected_quotation_id', $quoteB['id'])
            ->assertJsonPath('data.supplier_id', $supplierB->id)
            ->assertJsonPath('data.vendor', $supplierB->company_name);

        $this->putJson("/api/procurement/pos/{$po['id']}", [
            'selected_quotation_id' => null,
        ])->assertOk()
            ->assertJsonPath('data.selected_quotation_id', null)
            ->assertJsonPath('data.supplier_id', null)
            ->assertJsonPath('data.vendor_address', null);
    }

    public function test_completing_a_pending_supplier_assessment_makes_it_available_for_quotations(): void
    {
        [$prf, $items] = $this->prfWithItems(1);
        Sanctum::actingAs($this->user('admin'));
        $criteria = [
            'valid_commercial_registration' => true, 'valid_tax_registration' => true,
            'technical_support_available' => true, 'timely_competitive_quotations' => true,
            'clear_payment_lead_time' => true, 'clear_warranty_terms' => true, 'ehs_compliant' => false,
        ];

        // One criterion missing: saved as Pending, and it cannot quote.
        $supplier = $this->postJson('/api/procurement/suppliers', ['company_name' => 'New Vendor ' . Str::random(4)] + $criteria)
            ->assertCreated()->assertJsonPath('data.status', 'pending')->json('data');
        $quote = ['supplier_id' => $supplier['id'], 'received_date' => now()->toDateString(),
            'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 5]]];
        $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", $quote)->assertStatus(422);

        // Completing the assessment approves it, and it can quote.
        $this->putJson("/api/procurement/suppliers/{$supplier['id']}", ['ehs_compliant' => true])
            ->assertOk()->assertJsonPath('data.status', 'approved');
        $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", $quote)->assertCreated();

        // Unticking a criterion sends it back to Pending.
        $this->putJson("/api/procurement/suppliers/{$supplier['id']}", ['clear_warranty_terms' => false])
            ->assertOk()->assertJsonPath('data.status', 'pending');
    }

    public function test_the_po_number_follows_the_last_approved_po_and_skips_numbers_in_use(): void
    {
        [$prf] = $this->prfWithItems(1);
        $make = fn (?string $number, string $approval, string $status = 'draft') => PurchaseOrder::create([
            'prf_id' => $prf->id, 'po_number' => $number, 'date' => '2094-03-01', 'status' => $status,
            'approval_status' => $approval, 'created_by' => $this->user('admin')->id,
        ]);
        $make('POF-EG1-0004-2094', 'approved', 'issued');
        $make('POF-EG1-0005-2094', 'draft');
        $make('POF-EG1-0040-2094', 'draft');
        $po = $make(null, 'draft');

        Sanctum::actingAs($this->user('admin'));
        $number = $this->approve(['id' => $po->id]);
        $this->assertSame('POF-EG1-0006-2094', $number);
        // Approved again after a change: same number.
        $this->assertSame($number, $this->approve(['id' => $po->id]));
        $this->assertSame('POF-EG1-0007-2094', PurchaseOrder::generateNumber(2094));
    }

    /** Runs the three approvals as admin; returns the number given at the last one. */
    private function approve(array $po): ?string
    {
        PurchaseOrder::whereKey($po['id'])->update(['approval_status' => 'pending_procurement']);
        $before = PurchaseOrder::find($po['id'])->po_number;
        foreach (['pending_logistics', 'pending_depot', 'approved'] as $next) {
            $this->assertSame($before, PurchaseOrder::find($po['id'])->po_number);
            $this->postJson("/api/procurement/pos/{$po['id']}/decision", ['action' => 'approve'])
                ->assertOk()->assertJsonPath('data.approval_status', $next);
        }

        return PurchaseOrder::find($po['id'])->po_number;
    }

    private function poPayload(Prf $prf, array $quote): array
    {
        return [
            'prf_id' => $prf->id,
            'selected_quotation_id' => $quote['id'],
            'items' => collect($quote['items'])->map(fn ($it) => [
                'prf_item_id' => $it['prf_item_id'],
                'item_description' => $it['description'],
                'qty' => $it['qty'],
                'unit_price' => $it['unit_price'],
            ])->all(),
        ];
    }

    /** @return array{0: Prf, 1: array<int, PrfItem>} */
    private function prfWithItems(int $count, string $status = 'approved'): array
    {
        $prf = Prf::create([
            'prf_number' => 'PRF-EG1-2097-' . random_int(1000, 9999) . Str::upper(Str::random(3)),
            'requested_by' => $this->user('staff')->id,
            'date' => '2097-01-10',
            'material_category' => ['Components and Parts'],
            'status' => $status,
        ]);
        $items = [];
        for ($i = 1; $i <= $count; $i++) {
            $items[] = PrfItem::create(['prf_id' => $prf->id, 'sn' => $i, 'description' => "Item {$i}", 'quantity' => 2, 'unit' => 'pcs']);
        }
        return [$prf, $items];
    }

    public function test_vendor_details_reach_the_quotation_the_po_and_the_vendor_record(): void
    {
        [$prf, $items] = $this->prfWithItems(1);
        $supplier = $this->supplier();
        Sanctum::actingAs($this->user('procurement'));

        $quote = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplier->id, 'received_date' => '2098-01-15',
            'supplier_address' => 'Giza', 'supplier_phone' => '0100000000',
            'supplier_contact' => 'Test Contact', 'supplier_email' => 'sales@example.test',
            'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 5]],
        ])->assertCreated()->json('data');

        // Blanks of the vendor record are filled; what it had is not overwritten.
        $supplier->refresh();
        $this->assertSame(['Cairo', 'Test Contact', 'sales@example.test'],
            [$supplier->company_address, $supplier->interface_person, $supplier->phone_email]);

        $this->postJson('/api/procurement/pos', [
            'prf_id' => $prf->id, 'selected_quotation_id' => $quote['id'],
            'items' => [['prf_item_id' => $items[0]->id, 'item_description' => 'Item 1', 'qty' => 2, 'unit_price' => 5]],
        ])->assertCreated()
            ->assertJsonPath('data.vendor_address', 'Giza')
            ->assertJsonPath('data.vendor_contact', 'Test Contact')
            ->assertJsonPath('data.vendor_phone_email', '0100000000 · sales@example.test');
    }

    private function supplier(): ProcurementSupplier
    {
        return ProcurementSupplier::create([
            'supplier_number' => 'SUP-T-' . Str::upper(Str::random(8)),
            'company_name' => 'Supplier ' . Str::random(5),
            'company_address' => 'Cairo',
            'contact_number' => '0100000000',
            'status' => 'approved',
        ]);
    }

    private function user(string $role): User
    {
        $suffix = Str::lower(Str::random(10));
        return User::create([
            'name' => ucfirst($role) . " Quote {$suffix}",
            'email' => "prf-quote-{$role}-{$suffix}@example.test",
            'password' => bcrypt('test-only'),
            'role' => $role,
            'department' => 'admin',
            'is_active' => true,
        ]);
    }
}
