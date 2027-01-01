<?php

namespace Tests\Feature;

use App\Models\Employee;
use App\Models\LeaveRequest;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Lists must stay light: no signature images, and no extra queries per row. */
class ListPayloadTest extends TestCase
{
    use DatabaseTransactions;

    private const SIGNATURE = 'data:image/png;base64,bGlzdC1zaWduYXR1cmU=';

    private function admin(): User
    {
        return User::create([
            'name' => 'List Admin', 'email' => 'list-' . Str::lower(Str::random(8)) . '@example.test',
            'password' => bcrypt('test-only'), 'role' => 'admin', 'department' => 'admin',
            'is_active' => true, 'e_signature' => self::SIGNATURE,
        ]);
    }

    public function test_lists_leave_signatures_out_and_single_records_keep_them(): void
    {
        $admin = $this->admin();
        Sanctum::actingAs($admin);
        $employee = Employee::create([
            'name' => 'List Employee', 'position' => 'Technician', 'department' => 'cm',
            'work_location' => 'Mainline', 'status' => 'on_site', 'e_signature' => self::SIGNATURE,
        ]);
        $leave = LeaveRequest::create([
            'employee_id' => $employee->id, 'employee_name' => $employee->name, 'type' => 'lrf',
            'leave_type' => 'annual', 'status' => 'approved', 'depot_signature' => self::SIGNATURE,
        ]);

        $prf = \App\Models\Prf::create(['requested_by' => $admin->id, 'date' => today(), 'status' => 'approved']);
        $po = \App\Models\PurchaseOrder::create(['prf_id' => $prf->id, 'date' => today(), 'status' => 'received', 'approval_status' => 'approved', 'created_by' => $admin->id]);
        \App\Models\PurchaseOrderApproval::create(['po_id' => $po->id, 'stage' => 'depot_manager', 'action' => 'approve', 'approver_id' => $admin->id, 'acted_at' => now()]);

        foreach (['procurement/pos', 'procurement/pos?list=1', 'procurement/igis', 'leave-requests', 'users', 'auth/me', 'employees?light=1&per_page=500', 'release-notes'] as $list) {
            $this->assertStringNotContainsString('bGlzdC1zaWduYXR1cmU', $this->getJson("/api/{$list}")->assertOk()->getContent(), $list);
        }

        $this->assertTrue(collect($this->getJson('/api/users')->json())->firstWhere('id', $admin->id)['has_signature']);
        $this->getJson("/api/users/{$admin->id}/signature")->assertOk()->assertJsonPath('data.e_signature', self::SIGNATURE);
        $this->getJson("/api/employees/{$employee->id}")->assertOk()->assertJsonPath('e_signature', self::SIGNATURE);
        $this->getJson("/api/leave-requests/{$leave->id}")->assertOk()->assertJsonPath('data.depot_signature', self::SIGNATURE);
    }

    public function test_the_my_requests_card_shows_only_the_persons_own_leave_and_overtime(): void
    {
        $admin = $this->admin(); // sees everyone's requests elsewhere
        $own = Employee::create(['name' => 'Own Employee', 'position' => 'Manager', 'department' => 'cm', 'status' => 'on_site', 'user_id' => $admin->id]);
        $other = Employee::create(['name' => 'Other Employee', 'position' => 'Technician', 'department' => 'cm', 'status' => 'on_site']);
        $make = fn ($employee, $user, $type) => LeaveRequest::create(['employee_id' => $employee->id, 'employee_name' => $employee->name,
            'user_id' => $user?->id, 'type' => $type, 'status' => 'pending', 'depot_signature' => self::SIGNATURE])->id;
        $submitted = $make($own, $admin, 'lrf');
        $byOthers = $make($own, $this->admin(), 'otr'); // submitted for them by someone else
        $make($other, $this->admin(), 'lrf');

        Sanctum::actingAs($admin);
        $response = $this->getJson('/api/leave-requests?dashboard=mine')->assertOk();
        $this->assertEqualsCanonicalizing([$submitted, $byOthers], array_column($response->json('data'), 'id'));
        $this->assertStringNotContainsString('bGlzdC1zaWduYXR1cmU', $response->getContent());
    }

    public function test_staff_read_only_the_settings_their_forms_use(): void
    {
        \App\Models\SystemSetting::updateOrCreate(['key' => 'leave_purpose_options'], ['value' => 'Custom purpose']);
        \App\Models\SystemSetting::updateOrCreate(['key' => 'payroll_period_start'], ['value' => '26']);
        $staff = $this->admin();
        $staff->update(['role' => 'staff']);
        Sanctum::actingAs($staff);

        $data = $this->getJson('/api/settings')->assertOk()->json('data');
        $this->assertSame('Custom purpose', $data['leave_purpose_options']);
        $this->assertArrayNotHasKey('payroll_period_start', $data);
        $this->postJson('/api/settings', ['key' => 'leave_purpose_options', 'value' => 'x'])->assertForbidden();

        Sanctum::actingAs($this->admin());
        $this->assertSame('26', $this->getJson('/api/settings')->assertOk()->json('data.payroll_period_start'));
    }

    public function test_the_leave_list_does_not_query_once_per_request(): void
    {
        Sanctum::actingAs($this->admin());
        $manager = Employee::create(['name' => 'List Manager', 'position' => 'Engineer', 'department' => 'cm', 'status' => 'on_site']);
        $employee = Employee::create(['name' => 'Managed', 'position' => 'Technician', 'department' => 'cm',
            'status' => 'on_site', 'direct_manager_id' => $manager->id]);
        $add = fn () => LeaveRequest::create(['employee_id' => $employee->id, 'employee_name' => $employee->name,
            'type' => 'lrf', 'leave_type' => 'annual', 'status' => 'pending']);
        $count = function () {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->getJson('/api/leave-requests')->assertOk();

            return count(DB::getQueryLog());
        };

        $add();
        $count(); // the first call also processes due balances
        $before = $count();
        for ($i = 0; $i < 10; $i++) {
            $add();
        }
        $this->assertSame($before, $count());
    }
}
