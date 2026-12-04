// 責務: 結合テストの前に、接続先（WinUI 版 docker の Postgres）が設定されているかを確かめる
export default function setup() {
  if (!process.env.TEST_DATABASE_URL) {
    throw new Error(
      "TEST_DATABASE_URL が無い：../FarmFlow/docker/up.ps1 で起動し、postgres://postgres:<パスワード>@127.0.0.1:5433/postgres を設定する",
    );
  }
}
