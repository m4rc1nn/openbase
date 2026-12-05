import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import enMessages from "../messages/en.json";
import { SetupForm } from "@/features/auth/setup-form";
import { LoginForm } from "@/features/auth/login-form";
import { ResetPasswordForm } from "@/features/auth/reset-password-form";
import { UsersWorkspace } from "@/features/users/users-workspace";
import { ToastProvider } from "@/components/openbase/toast-provider";
import { AuthProvider } from "@/components/layout/auth-context";

const mockReplace = vi.fn();
const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: mockReplace,
    refresh: mockRefresh,
    push: vi.fn(),
  }),
  usePathname: () => "/settings/users",
}));

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return function Wrapper({ children }: { readonly children: ReactNode }) {
    return (
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <AuthProvider
              user={{
                id: "01900000-0000-7000-8000-000000000010",
                accountId: "01900000-0000-7000-8000-000000000001",
                email: "admin@openbase.test",
                name: "Owner",
                role: "admin",
                status: "ACTIVE",
                scopes: ["users:read", "users:write"],
                mustChangePassword: false,
                lastLoginAt: null,
                createdAt: "2026-12-05T12:00:00.000Z",
              }}
            >
              {children}
            </AuthProvider>
          </ToastProvider>
        </QueryClientProvider>
      </NextIntlClientProvider>
    );
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mockReplace.mockReset();
  mockRefresh.mockReset();
});

describe("First-install SetupForm", () => {
  it("renders strictly email and password fields and submits to /api/auth/setup", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          user: {
            id: "01900000-0000-7000-8000-000000000010",
            accountId: "01900000-0000-7000-8000-000000000001",
            email: "owner@company.com",
            name: null,
            role: "admin",
            status: "ACTIVE",
            scopes: ["users:read", "users:write"],
            mustChangePassword: false,
            lastLoginAt: null,
            createdAt: "2026-12-05T12:00:00.000Z",
          },
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      ),
    );

    render(<SetupForm />, { wrapper: createWrapper() });

    const emailInput = screen.getByLabelText(/^email$/i);
    const passwordInput = screen.getByLabelText(/^password$/i);

    fireEvent.change(emailInput, { target: { value: "owner@company.com" } });
    fireEvent.change(passwordInput, {
      target: { value: "super-secure-password-123" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /create admin account/i }),
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/setup",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            email: "owner@company.com",
            password: "super-secure-password-123",
          }),
        }),
      );
    });

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/");
    });
  });
});

describe("LoginForm and ResetPasswordForm", () => {
  it("shows self-hosted host CLI and admin-reset recovery instructions on Forgot password", () => {
    render(<LoginForm />, { wrapper: createWrapper() });

    fireEvent.click(screen.getByRole("button", { name: /forgot password/i }));

    expect(screen.getByText(/pnpm run admin:reset-password/i)).toBeDefined();
    expect(screen.getByText(/Settings -> Users/i)).toBeDefined();
  });

  it("validates matching passwords and submits reset token to /api/auth/reset-password", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    render(<ResetPasswordForm initialToken="ob_rst_sample_token_123456" />, {
      wrapper: createWrapper(),
    });

    fireEvent.change(screen.getByLabelText(/^new password$/i), {
      target: { value: "brand-new-password-123" },
    });
    fireEvent.change(screen.getByLabelText(/^confirm password$/i), {
      target: { value: "brand-new-password-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save password/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/reset-password",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            token: "ob_rst_sample_token_123456",
            newPassword: "brand-new-password-123",
          }),
        }),
      );
    });

    expect(await screen.findByText(/password updated/i)).toBeDefined();
  });
});

describe("UsersWorkspace", () => {
  it("lists team members and displays one-time invite link after creating a manager", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url === "/api/proxy/v1/users" && method === "GET") {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "01900000-0000-7000-8000-000000000010",
                accountId: "01900000-0000-7000-8000-000000000001",
                email: "admin@openbase.test",
                name: "Owner",
                role: "admin",
                status: "ACTIVE",
                mustChangePassword: false,
                hasPassword: true,
                lastLoginAt: null,
                createdAt: "2026-12-05T12:00:00.000Z",
                updatedAt: "2026-12-05T12:00:00.000Z",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url === "/api/proxy/v1/users" && method === "POST") {
        return new Response(
          JSON.stringify({
            user: {
              id: "01900000-0000-7000-8000-000000000020",
              accountId: "01900000-0000-7000-8000-000000000001",
              email: "manager@company.com",
              name: "Jane Manager",
              role: "manager",
              status: "ACTIVE",
              mustChangePassword: false,
              hasPassword: false,
              lastLoginAt: null,
              createdAt: "2026-12-05T12:05:00.000Z",
              updatedAt: "2026-12-05T12:05:00.000Z",
            },
            inviteToken: "ob_rst_manager_invite_999",
            inviteExpiresAt: "2026-12-06T12:05:00.000Z",
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(<UsersWorkspace />, { wrapper: createWrapper() });

    expect(await screen.findByText("admin@openbase.test")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /add user/i }));
    fireEvent.change(screen.getByLabelText(/^email$/i), {
      target: { value: "manager@company.com" },
    });
    fireEvent.change(screen.getByLabelText(/display name/i), {
      target: { value: "Jane Manager" },
    });
    fireEvent.click(screen.getByRole("button", { name: /create user/i }));

    expect(await screen.findByText(/one-time invite link/i)).toBeDefined();
    const urlInput = screen.getByLabelText(
      /one-time setup url/i,
    ) as HTMLInputElement;
    expect(urlInput.value).toContain(
      "/reset-password?token=ob_rst_manager_invite_999",
    );
  });
});
