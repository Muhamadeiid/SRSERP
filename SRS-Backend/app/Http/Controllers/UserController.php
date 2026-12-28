<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Models\Employee;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class UserController extends Controller
{
    public function index()
    {
        // The signature images stay out of the list: signature() returns one.
        $users = User::with('manager:id,name,profile_photo_path')
            ->select(\App\Support\ListColumns::without(new User(), ['e_signature']))
            ->selectRaw("CASE WHEN COALESCE(users.e_signature, '') <> '' THEN 1 ELSE 0 END AS has_signature")
            ->withCasts(['has_signature' => 'boolean'])
            ->get();

        // Attach the linked employee record (name, position) for each user
        $empByUserId = Employee::active()->whereIn('user_id', $users->pluck('id'))
            ->select('id', 'name', 'position', 'department', 'user_id')
            ->get()
            ->keyBy('user_id');

        $users->each(function ($u) use ($empByUserId) {
            $u->setAttribute('linked_employee', $empByUserId->get($u->id));
        });

        return response()->json($users);
    }

    public function store(Request $request)
    {
        if ($request->filled('department')) {
            $request->merge(['department' => strtolower(trim((string) $request->department))]);
        }

        $data = $request->validate([
            'name'            => 'required|string|max:255',
            'email'           => 'required|email|unique:users',
            'company_email'   => 'nullable|email|max:255',
            'mobile_number'   => 'nullable|string|max:50',
            'password'        => 'required|string|min:8',
            'role'            => 'required|in:admin,depot_manager,manager,staff,ccp,hr,material_controller,procurement,ehs,ehs_manager,store_staff,hm_supervisor',
            'department'      => [
                'required',
                Rule::exists('lookups', 'key')->where(
                    fn ($query) => $query->where('type', 'department')->where('is_active', true)
                ),
            ],
            'manager_id'      => 'nullable|exists:users,id',
            'is_team_manager' => 'sometimes|boolean',
        ]);

        if ($data['role'] === 'hm_supervisor' && $data['department'] !== 'hm') {
            throw ValidationException::withMessages(['department' => 'HM Supervisor must belong to HM.']);
        }

        // Prevent self-assignment (no id yet on create, so nothing to check)
        $data['department'] = strtolower(trim($data['department']));
        $data['password'] = Hash::make($data['password']);
        $user = User::create($data);
        if (array_key_exists('manager_id', $data)) {
            \App\Services\ManagerHierarchyService::syncFromUser($user);
        }

        return response()->json($user->load('manager:id,name,profile_photo_path'), 201);
    }

    public function update(Request $request, User $user)
    {
        if ($request->filled('department')) {
            $request->merge(['department' => strtolower(trim((string) $request->department))]);
        }

        $data = $request->validate([
            'name'            => 'sometimes|string|max:255',
            'email'           => 'sometimes|email|unique:users,email,' . $user->id,
            'company_email'   => 'nullable|email|max:255',
            'mobile_number'   => 'nullable|string|max:50',
            'role'            => 'sometimes|in:admin,depot_manager,manager,staff,ccp,hr,material_controller,procurement,ehs,ehs_manager,store_staff,hm_supervisor',
            'department'      => [
                'sometimes',
                Rule::exists('lookups', 'key')->where(
                    fn ($query) => $query->where('type', 'department')->where('is_active', true)
                ),
            ],
            'is_active'       => 'sometimes|boolean',
            'is_team_manager' => 'sometimes|boolean',
            'manager_id'      => 'nullable|exists:users,id',
        ]);

        if (($data['role'] ?? $user->role) === 'hm_supervisor'
            && ($data['department'] ?? $user->department) !== 'hm') {
            throw ValidationException::withMessages(['department' => 'HM Supervisor must belong to HM.']);
        }

        // Prevent a user from assigning themselves as their own manager
        if (isset($data['manager_id']) && (int) $data['manager_id'] === $user->id) {
            return response()->json(['message' => 'A user cannot be their own manager.'], 422);
        }

        if (isset($data['department'])) {
            $data['department'] = strtolower(trim($data['department']));
        }

        DB::transaction(function () use ($user, $data) {
            $user->update($data);
            if (!$user->is_active) {
                $user->tokens()->delete();
            }
        });
        if (array_key_exists('manager_id', $data)) {
            \App\Services\ManagerHierarchyService::syncFromUser($user->fresh());
        }

        return response()->json($user->load('manager:id,name,profile_photo_path'));
    }

    /**
     * GET /api/users/subordinates
     * Returns all users whose manager_id = the authenticated user.
     */
    public function subordinates(Request $request)
    {
        $subs = User::where('manager_id', $request->user()->id)
            ->with('manager:id,name,profile_photo_path')
            ->get(['id', 'name', 'email', 'role', 'department', 'is_active', 'manager_id', 'profile_photo_path']);

        return response()->json($subs);
    }

    /**
     * GET /api/users/managers
     * Returns all user accounts with a managerial role, with their assigned employee count.
     */
    public function managers()
    {
        // Filter by the explicit is_team_manager flag so system-level roles
        // (admin, procurement, ehs) don't clutter Manager Account Assignments.
        // Anyone flagged, plus depot_manager as a safety net, is included.
        $managers = User::where(function ($q) {
                $q->where('is_team_manager', true)
                  ->orWhere('role', 'depot_manager');
            })
            ->where('is_active', true)
            ->withCount(['assignedEmployees' => fn ($q) => $q->active()])
            ->orderByRaw("FIELD(role, 'depot_manager', 'manager', 'hr', 'admin')")
            ->get(['id', 'name', 'email', 'role', 'department', 'is_team_manager']);

        return response()->json($managers);
    }

    /**
     * GET /api/users/depot-manager
     * Returns the depot manager (public — any authenticated user).
     * Used by resignation / leave / OT forms to auto-fill the depot manager name.
     */
    public function depotManager()
    {
        $dm = User::where('role', 'depot_manager')
            ->where('is_active', true)
            ->first(['id', 'name', 'role']);

        // Name only: these endpoints are open to every signed-in user, so they
        // must never hand out the officer's e-signature image or contact details.
        if ($dm) {
            $employeeName = Employee::active()->where('user_id', $dm->id)->value('name');
            if ($employeeName) {
                $dm->setAttribute('name', $employeeName);
            }
        }

        return response()->json($dm);
    }

    /**
     * GET /api/users/hr-officer
     * Returns the HR representative (any active Human Resources user).
     * Public — any authenticated user.
     */
    public function hrOfficer()
    {
        $hr = User::where('role', 'hr')
            ->where('is_active', true)
            ->first(['id', 'name', 'role']);

        // Name only: these endpoints are open to every signed-in user, so they
        // must never hand out the officer's e-signature image or contact details.
        if ($hr) {
            $employeeName = Employee::active()->where('user_id', $hr->id)->value('name');
            if ($employeeName) {
                $hr->setAttribute('name', $employeeName);
            }
        }

        return response()->json($hr);
    }

    /**
     * GET /api/users/{user}/assigned-employees
     * Returns all employees assigned to this manager user.
     */
    public function assignedEmployees(User $user)
    {
        $employees = Employee::active()->where('user_manager_id', $user->id)
            ->orderBy('name')
            ->get(['id', 'name', 'ibs_code', 'position', 'department', 'user_manager_id']);

        return response()->json($employees);
    }

    /**
     * POST /api/users/{user}/link-employee
     * Link a user account to an employee record (sets employees.user_id = user.id).
     * Body: { employee_id } — pass null to unlink.
     */
    public function linkEmployee(Request $request, User $user)
    {
        $data = $request->validate([
            'employee_id' => 'nullable|exists:employees,id',
        ]);

        // Clear previous link if any
        Employee::where('user_id', $user->id)->update(['user_id' => null]);

        if ($data['employee_id']) {
            Employee::active()->where('id', $data['employee_id'])->update(['user_id' => $user->id]);
            $employee = Employee::active()->findOrFail($data['employee_id']);
            \App\Services\ManagerHierarchyService::reconcileLinkedEmployee($user->fresh(), $employee);
        }

        $linked = $data['employee_id']
            ? Employee::active()->where('id', $data['employee_id'])->select('id', 'name', 'position', 'department')->first()
            : null;

        return response()->json(['success' => true, 'linked_employee' => $linked]);
    }

    /**
     * POST /api/users/{user}/assign-employee
     * Assign or unassign an employee to/from this manager user.
     * Body: { employee_id, assign: true|false }
     */
    public function assignEmployee(Request $request, User $user)
    {
        $data = $request->validate([
            'employee_id' => 'required|exists:employees,id',
            'assign'      => 'required|boolean',
        ]);

        $employee = Employee::active()->findOrFail($data['employee_id']);
        $managerEmployee = Employee::active()->where('user_id', $user->id)->first();

        if ($data['assign'] && !$managerEmployee) {
            return response()->json([
                'message' => 'Link this manager account to its Workforce employee first.',
            ], 422);
        }
        if ($data['assign'] && \App\Services\ManagerHierarchyService::wouldCreateCycle(
            $employee->id,
            $managerEmployee->id
        )) {
            return response()->json([
                'message' => 'This manager selection would create a loop in the organization chart.',
            ], 422);
        }

        $employee->update([
            'direct_manager_id' => $data['assign'] ? $managerEmployee->id : null,
            'manager_manual' => (bool) $data['assign'],
        ]);
        \App\Services\ManagerHierarchyService::syncFromEmployee($employee->fresh());

        return response()->json(['success' => true]);
    }

    public function resetPassword(Request $request, User $user)
    {
        $data = $request->validate([
            'password'              => 'required|string|min:8|confirmed',
            'password_confirmation' => 'required',
            'target_user_id'         => 'required|integer',
            'target_email'           => 'required|email',
        ]);

        if ((int) $data['target_user_id'] !== (int) $user->id
            || strtolower(trim($data['target_email'])) !== strtolower(trim($user->email))) {
            return response()->json([
                'message' => 'The selected account changed. No password was updated. Please reopen the account and try again.',
            ], 409);
        }

        DB::transaction(function () use ($user, $data) {
            $user->update(['password' => Hash::make($data['password'])]);
            $user->tokens()->delete();
        });

        return response()->json([
            'message' => 'Password reset successfully',
            'user' => ['id' => $user->id, 'name' => $user->name, 'email' => $user->email],
        ]);
    }

    public function destroy(User $user)
    {
        if ($user->id === request()->user()->id) {
            return response()->json(['message' => 'Cannot delete your own account'], 422);
        }

        $user->delete();
        return response()->json(['message' => 'User deleted']);
    }

    /** GET /api/users/{user}/signature */
    public function signature(User $user)
    {
        return response()->json(['success' => true, 'data' => ['e_signature' => $user->e_signature]]);
    }

    /**
     * POST /api/users/{user}/signature
     * Admin sets e_signature for any user
     */
    public function saveSignature(Request $request, User $user)
    {
        $request->validate([
            'e_signature' => 'required|string|max:524288',
        ]);

        $user->update(['e_signature' => $request->e_signature]);

        return response()->json(['success' => true, 'message' => 'Signature saved.', 'data' => $user]);
    }
}
