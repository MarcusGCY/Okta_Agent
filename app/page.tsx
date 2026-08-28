import { auth, signIn } from "@/auth";
import { redirect } from "next/navigation";

export default async function Home() {
  const session = await auth();
  if (session) redirect("/chat");

  return (
    <div className="flex min-h-screen items-center justify-center bg-white dark:bg-neutral-950">
      <div className="flex flex-col items-center gap-6 text-center px-4">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-600 shadow-lg">
          <span className="text-2xl font-bold text-white">OK</span>
        </div>
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">Okta Agent</h1>
          <p className="mt-2 text-sm text-neutral-500">
            AI-powered assistant to manage your Okta organization
          </p>
        </div>
        <form
          action={async () => {
            "use server";
            await signIn("okta", { redirectTo: "/chat" });
          }}
        >
          <button
            type="submit"
            className="flex items-center gap-2.5 rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 active:scale-95 transition-all"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 32 32"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              className="shrink-0"
            >
              <circle cx="16" cy="16" r="14" fill="white" fillOpacity="0.2" />
              <circle cx="16" cy="16" r="6" fill="white" />
            </svg>
            Sign in with Okta
          </button>
        </form>
      </div>
    </div>
  );
}
