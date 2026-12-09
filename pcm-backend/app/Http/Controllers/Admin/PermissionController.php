<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Models\Permission;
use App\Models\Role;
use App\Support\AccessCatalog;
use Illuminate\Http\Request;

class PermissionController extends Controller
{
    public function index()
    {
        return Permission::orderBy('sort')->get();
    }

    public function forRole(Role $role)
    {
        return response()->json([
            'role' => $role->only('id', 'code', 'name', 'is_system'),
            'permissions' => $role->permissions()->pluck('code')->values(),
        ]);
    }

    public function sync(Request $request, Role $role)
    {
        if ($role->code === AccessCatalog::SUPERADMIN) {
            return response()->json([
                'message' => 'Super Admin selalu punya semua izin dan tidak bisa dibatasi.',
            ], 422);
        }

        $data = $request->validate([
            'permissions' => ['present', 'array'],
            'permissions.*' => ['string', 'exists:permissions,code'],
        ]);

        $actor = $request->user();
        if (! $actor->isSuperAdmin()) {
            abort_if($role->code === $actor->role, 403, 'Akses ditolak: tidak bisa mengubah hak akses role sendiri.');
            abort_if((int) $role->level >= $actor->roleLevel(), 403, 'Akses ditolak: role tersebut setara atau lebih tinggi dari role Anda.');

            $added = array_diff($data['permissions'], $role->permissions()->pluck('code')->all(), $actor->permissionCodes());
            abort_if($added !== [], 403, 'Akses ditolak: Anda tidak memiliki izin '.implode(', ', $added).'.');
        }

        $ids = Permission::whereIn('code', $data['permissions'])->pluck('id');
        $role->permissions()->sync($ids);

        return response()->json([
            'role' => $role->code,
            'permissions' => $role->permissions()->pluck('code')->values(),
        ]);
    }
}
