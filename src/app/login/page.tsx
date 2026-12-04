// 責務: ログイン画面（サインアップは無い。アカウントは依頼者が Supabase で作る。設計書 §5.4）
import { LoginForm } from "./login-form";

export default function LoginPage() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-bold">FarmFlow</h1>
      <LoginForm />
    </main>
  );
}
