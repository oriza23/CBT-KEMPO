"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, Plus, X } from "lucide-react";

import { apiFetch } from "@/src/lib/api";
import { scheduleEffectTask } from "@/src/lib/scheduleEffect";
import type { ApiErrorResponse, StaffUser } from "@/src/types/cbt";

type ProctorStaffManagementPanelProps = {
  currentUserId: string;
};

function getErrorMessage(payload: unknown, fallback: string): string {
  if (
    payload &&
    typeof payload === "object" &&
    "message" in payload &&
    typeof (payload as ApiErrorResponse).message === "string"
  ) {
    return (payload as ApiErrorResponse).message;
  }
  return fallback;
}

function roleLabel(role: StaffUser["role"]): string {
  return role === "admin" ? "Admin" : "Proktor";
}

export default function ProctorStaffManagementPanel({
  currentUserId,
}: ProctorStaffManagementPanelProps) {
  const [staff, setStaff] = useState<StaffUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [addFullName, setAddFullName] = useState("");
  const [addUsername, setAddUsername] = useState("");
  const [addPassword, setAddPassword] = useState("");
  const [addRole, setAddRole] = useState<"proctor" | "admin">("proctor");
  const [showAddPassword, setShowAddPassword] = useState(false);
  const [addModalError, setAddModalError] = useState<string | null>(null);
  const [isSubmittingAdd, setIsSubmittingAdd] = useState(false);

  const [passwordTarget, setPasswordTarget] = useState<StaffUser | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [passwordModalError, setPasswordModalError] = useState<string | null>(
    null,
  );
  const [isSubmittingPassword, setIsSubmittingPassword] = useState(false);

  const loadStaff = useCallback(async () => {
    setError(null);
    const response = await apiFetch("/proctor/staff");
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(
        getErrorMessage(body, "Gagal memuat daftar akun proktor."),
      );
    }
    setStaff(Array.isArray(body) ? (body as StaffUser[]) : []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const cancelSchedule = scheduleEffectTask(() => {
      setIsLoading(true);
      void loadStaff()
        .catch((caught) => {
          if (!cancelled) {
            setError(
              caught instanceof Error && caught.message.trim()
                ? caught.message
                : "Gagal memuat daftar akun proktor.",
            );
          }
        })
        .finally(() => {
          if (!cancelled) {
            setIsLoading(false);
          }
        });
    });
    return () => {
      cancelled = true;
      cancelSchedule();
    };
  }, [loadStaff]);

  function openAddModal() {
    setAddFullName("");
    setAddUsername("");
    setAddPassword("");
    setAddRole("proctor");
    setShowAddPassword(false);
    setAddModalError(null);
    setIsAddOpen(true);
  }

  function openPasswordModal(member: StaffUser) {
    setPasswordTarget(member);
    setNewPassword("");
    setShowNewPassword(false);
    setPasswordModalError(null);
  }

  async function handleCreateStaff(event: FormEvent) {
    event.preventDefault();
    setAddModalError(null);
    setSuccess(null);

    const full_name = addFullName.trim();
    const username = addUsername.trim();
    if (!full_name || !username) {
      setAddModalError("Nama lengkap dan username wajib diisi.");
      return;
    }
    if (addPassword.length < 6) {
      setAddModalError("Password minimal 6 karakter.");
      return;
    }

    setIsSubmittingAdd(true);
    try {
      const response = await apiFetch("/proctor/staff", {
        method: "POST",
        body: JSON.stringify({
          full_name,
          username,
          password: addPassword,
          role: addRole,
        }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setAddModalError(
          getErrorMessage(body, "Gagal menambahkan akun proktor."),
        );
        return;
      }

      setIsAddOpen(false);
      setSuccess("Akun proktor berhasil ditambahkan.");
      await loadStaff();
    } catch {
      setAddModalError("Tidak dapat terhubung ke server.");
    } finally {
      setIsSubmittingAdd(false);
    }
  }

  async function handleUpdatePassword(event: FormEvent) {
    event.preventDefault();
    if (!passwordTarget) return;

    setPasswordModalError(null);
    setSuccess(null);

    if (newPassword.length < 6) {
      setPasswordModalError("Password minimal 6 karakter.");
      return;
    }

    setIsSubmittingPassword(true);
    try {
      const response = await apiFetch(
        `/proctor/staff/${passwordTarget.id}/password`,
        {
          method: "PUT",
          body: JSON.stringify({ new_password: newPassword }),
        },
      );
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setPasswordModalError(
          getErrorMessage(body, "Gagal memperbarui password."),
        );
        return;
      }

      setPasswordTarget(null);
      setSuccess(`Password akun ${passwordTarget.username} berhasil diubah.`);
    } catch {
      setPasswordModalError("Tidak dapat terhubung ke server.");
    } finally {
      setIsSubmittingPassword(false);
    }
  }

  async function handleDelete(member: StaffUser) {
    if (member.id === currentUserId) return;

    const confirmed = window.confirm(
      `Hapus akun "${member.full_name}" (${member.username})? Tindakan ini tidak dapat dibatalkan.`,
    );
    if (!confirmed) return;

    setError(null);
    setSuccess(null);

    try {
      const response = await apiFetch(`/proctor/staff/${member.id}`, {
        method: "DELETE",
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(getErrorMessage(body, "Gagal menghapus akun."));
        return;
      }
      setSuccess(`Akun ${member.username} berhasil dihapus.`);
      await loadStaff();
    } catch {
      setError("Tidak dapat terhubung ke server saat menghapus akun.");
    }
  }

  return (
    <section className="mt-6 rounded-xl bg-white p-6 shadow-md">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Manajemen Akun Proktor &amp; Admin
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Tambah, ubah password, atau hapus akun pengelola ujian.
          </p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg bg-[#007bff] px-4 text-sm font-semibold text-white hover:bg-[#0069d9]"
        >
          <Plus className="h-4 w-4" aria-hidden />
          Tambah Akun Proktor
        </button>
      </div>

      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {error}
        </div>
      ) : null}

      {success ? (
        <div className="mt-4 rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm font-medium text-green-800">
          {success}
        </div>
      ) : null}

      <div className="mt-6 overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
            <tr>
              <th className="px-4 py-3">Nama Lengkap</th>
              <th className="px-4 py-3">Username</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Status Login</th>
              <th className="px-4 py-3">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {isLoading ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-8 text-center text-slate-500"
                >
                  Memuat daftar akun...
                </td>
              </tr>
            ) : staff.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-8 text-center text-slate-500"
                >
                  Belum ada akun proktor atau admin.
                </td>
              </tr>
            ) : (
              staff.map((member) => {
                const isSelf = member.id === currentUserId;
                return (
                  <tr key={member.id} className="bg-white">
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {member.full_name}
                      {isSelf ? (
                        <span className="ml-2 text-xs font-normal text-slate-500">
                          (Anda)
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {member.username}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${
                          member.role === "admin"
                            ? "bg-blue-100 text-blue-800"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {roleLabel(member.role)}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {member.is_logged_in ? (
                        <span className="text-xs font-semibold text-green-700">
                          Sedang login
                        </span>
                      ) : (
                        <span className="text-xs text-slate-500">Offline</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => openPasswordModal(member)}
                          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Ganti Password
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(member)}
                          disabled={isSelf}
                          title={
                            isSelf
                              ? "Tidak dapat menghapus akun yang sedang digunakan"
                              : undefined
                          }
                          className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-400 disabled:hover:bg-transparent"
                        >
                          Hapus
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {isAddOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-lg font-bold text-slate-900">
                Tambah Akun Proktor
              </h3>
              <button
                type="button"
                onClick={() => setIsAddOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Tutup modal"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>

            {addModalError ? (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
              >
                {addModalError}
              </div>
            ) : null}

            <form
              className="mt-4 space-y-3"
              onSubmit={(event) => void handleCreateStaff(event)}
            >
              <label className="block text-sm font-semibold text-slate-700">
                Nama Lengkap
                <input
                  value={addFullName}
                  onChange={(event) => setAddFullName(event.target.value)}
                  placeholder="Proktor Lab 2"
                  className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-3 font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Username
                <input
                  value={addUsername}
                  onChange={(event) => setAddUsername(event.target.value)}
                  placeholder="proktor2"
                  autoComplete="off"
                  className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-3 font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Password
                <div className="relative mt-1">
                  <input
                    type={showAddPassword ? "text" : "password"}
                    value={addPassword}
                    onChange={(event) => setAddPassword(event.target.value)}
                    autoComplete="new-password"
                    className="h-11 w-full rounded-lg border border-slate-300 px-3 pr-11 font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAddPassword((value) => !value)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-500 hover:bg-slate-100"
                    aria-label={
                      showAddPassword ? "Sembunyikan password" : "Tampilkan password"
                    }
                  >
                    {showAddPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden />
                    )}
                  </button>
                </div>
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Role / Peran
                <select
                  value={addRole}
                  onChange={(event) =>
                    setAddRole(event.target.value as "proctor" | "admin")
                  }
                  className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-3 font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                >
                  <option value="proctor">Proktor</option>
                  <option value="admin">Admin</option>
                </select>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddOpen(false)}
                  className="h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAdd}
                  className="h-10 rounded-lg bg-[#007bff] px-4 text-sm font-semibold text-white hover:bg-[#0069d9] disabled:bg-blue-300"
                >
                  {isSubmittingAdd ? "Menyimpan..." : "Simpan Akun"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {passwordTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-lg font-bold text-slate-900">Ganti Password</h3>
              <button
                type="button"
                onClick={() => setPasswordTarget(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Tutup modal"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <p className="mt-1 text-sm text-slate-600">
              Akun:{" "}
              <span className="font-semibold">{passwordTarget.full_name}</span> (
              {passwordTarget.username})
            </p>

            {passwordModalError ? (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
              >
                {passwordModalError}
              </div>
            ) : null}

            <form
              className="mt-4 space-y-3"
              onSubmit={(event) => void handleUpdatePassword(event)}
            >
              <label className="block text-sm font-semibold text-slate-700">
                Password Baru
                <div className="relative mt-1">
                  <input
                    type={showNewPassword ? "text" : "password"}
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    autoComplete="new-password"
                    className="h-11 w-full rounded-lg border border-slate-300 px-3 pr-11 font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((value) => !value)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-500 hover:bg-slate-100"
                    aria-label={
                      showNewPassword
                        ? "Sembunyikan password"
                        : "Tampilkan password"
                    }
                  >
                    {showNewPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden />
                    )}
                  </button>
                </div>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPasswordTarget(null)}
                  className="h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingPassword}
                  className="h-10 rounded-lg bg-[#007bff] px-4 text-sm font-semibold text-white hover:bg-[#0069d9] disabled:bg-blue-300"
                >
                  {isSubmittingPassword ? "Menyimpan..." : "Simpan Password"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}