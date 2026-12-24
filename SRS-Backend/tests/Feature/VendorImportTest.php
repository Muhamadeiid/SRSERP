<?php

namespace Tests\Feature;

use App\Models\ProcurementSupplier;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class VendorImportTest extends TestCase
{
    use DatabaseTransactions;

    private const YES = [
        'valid_commercial_registration' => true, 'valid_tax_registration' => true, 'technical_support_available' => true,
        'timely_competitive_quotations' => true, 'clear_payment_lead_time' => true, 'clear_warranty_terms' => true,
        'ehs_compliant' => true,
    ];

    public function test_vendor_master_list_rows_create_vendors_with_their_evaluation(): void
    {
        $tag = Str::upper(Str::random(5));
        $existing = ProcurementSupplier::create([
            'supplier_number' => 'NSA-T-' . $tag, 'company_name' => "Existing {$tag}", 'status' => 'approved',
            'specialties' => 'Kept as is', 'origin' => null,
        ]);
        Sanctum::actingAs($this->user('procurement'));

        $res = $this->postJson('/api/procurement/suppliers/import', ['rows' => [
            ['company_name' => "  Lubri   {$tag} ", 'specialties' => 'Oils', 'business_type' => 'Manufacturer',
                'lead_time' => 'Week', 'origin' => 'Egypt', 'interface_person' => 'Test Contact', 'contact_number' => '01000000000',
                'evaluation_date' => '2026-01-14',
                'ratings' => ['c01' => 5, 'c02' => 5, 'c03' => 5, 'c04' => 5, 'c05' => 5, 'c06' => 5, 'c07' => 5, 'c08' => 5, 'c09' => 4, 'c10' => 5],
            ] + self::YES,
            ['company_name' => "Workshop {$tag}", 'evaluation_date' => '2026-01-14',
                'ratings' => ['c01' => 3, 'c02' => 2, 'c03' => 3, 'c04' => 3, 'c05' => 2, 'c06' => 2, 'c07' => 4, 'c08' => 3, 'c09' => 4, 'c10' => 5],
            ] + self::YES,
            ['company_name' => "No Papers {$tag}", 'valid_tax_registration' => false] + array_diff_key(self::YES, ['valid_tax_registration' => 1]),
            ['company_name' => "existing {$tag}", 'specialties' => 'Overwrite?', 'origin' => 'Egypt', 'evaluation_date' => '2026-01-14',
                'ratings' => ['c01' => 5, 'c02' => 5, 'c03' => 5, 'c04' => 5, 'c05' => 5, 'c06' => 5, 'c07' => 5, 'c08' => 5, 'c09' => 5, 'c10' => 5]],
        ]])->assertOk()->json('data');

        $this->assertSame([3, 1, 0, 3], [$res['created'], $res['updated'], $res['unchanged'], $res['evaluations']]);

        $vendor = ProcurementSupplier::where('company_name', "Lubri {$tag}")->firstOrFail();
        $this->assertSame('approved', $vendor->status);
        $this->assertSame('Week', $vendor->lead_time);
        $this->assertEquals(99.0, (float) $vendor->latest_performance_percentage);
        $this->assertSame(3, (int) $vendor->successful_deliveries);
        $this->assertSame('2026-07-14', $vendor->next_evaluation_at->toDateString());
        $this->assertStringStartsWith('NSA-EG1-', $vendor->supplier_number);
        $this->assertCount(1, $vendor->evaluations);

        // 62 % is below 70 %: first weak result asks for improvement, not suspension.
        $this->assertSame('re_evaluation', ProcurementSupplier::where('company_name', "Workshop {$tag}")->value('status'));
        $this->assertSame('pending', ProcurementSupplier::where('company_name', "No Papers {$tag}")->value('status'));

        $existing->refresh();
        $this->assertSame('Kept as is', $existing->specialties);
        $this->assertSame('Egypt', $existing->origin);
        // Already approved in the system: an import never demotes it to Pending.
        $this->assertSame('approved', $existing->status);

        // Importing the same file again adds nothing.
        $again = $this->postJson('/api/procurement/suppliers/import', ['rows' => [
            ['company_name' => "Lubri {$tag}", 'evaluation_date' => '2026-01-14',
                'ratings' => ['c01' => 5, 'c02' => 5, 'c03' => 5, 'c04' => 5, 'c05' => 5, 'c06' => 5, 'c07' => 5, 'c08' => 5, 'c09' => 4, 'c10' => 5]],
        ]])->assertOk()->json('data');
        $this->assertSame([0, 0], [$again['created'], $again['evaluations']]);
        $this->assertCount(1, $vendor->fresh()->evaluations);
    }

    public function test_only_procurement_can_import_vendors(): void
    {
        Sanctum::actingAs($this->user('staff'));
        $this->postJson('/api/procurement/suppliers/import', ['rows' => [['company_name' => 'X']]])->assertForbidden();
    }

    private function user(string $role): User
    {
        return User::create([
            'name' => ucfirst($role) . ' ' . Str::random(4), 'email' => Str::random(10) . '@example.test',
            'password' => bcrypt('test-only'), 'role' => $role, 'department' => 'procurement', 'is_active' => true,
        ]);
    }
}
