# Even Hub Simulator 用のローカル表示フィクスチャ

`examples/even-app/` は星空とランニングの定型値を切り替えて同じテキスト枠に送る Plugin 専用の例。カメラやセンサーの権限、実機、アカウントは不要。SDK `0.0.16` と Simulator `0.9.5` は `package.json` で固定している。通常のテストは npm パッケージをインストールせずに実行できる。

Simulator を使う場合は、デスクトップの WebView ランタイムと npm レジストリへのアクセスがある環境で、リポジトリ直下から実行する。Node.js 22.12 以降、または 24 を使う。インストールはローカルプロジェクトに行う。

```sh
npm ci
npm run fixture:serve
```

別のターミナルで Simulator を起動する。

```sh
npm run fixture:simulate
```

1. Simulator の WebView で **Connect** を押し、起動テキスト `Even` が見えることを確認する。
2. **Show sky sample** と **Show running sample** を順に押し、`土星  方位 156°  高度 35°` と `2.40 km  5:15 /km` を表示できるか確認する。
3. **Disconnect**、**Connect** の順に押し、新しいサンプルを押したときに更新されることを確認する。切断やキューの期限を過ぎただけでは、直前の表示が残り得る。
4. Simulator のタップとダブルタップで WebView の状態表示に `select` と `back` が出ることを確認する。描画を採取する場合は `http://127.0.0.1:9898/api/screenshot/glasses` を使う。
5. 確認後は Simulator と開発サーバーを終了する。

2026-12-07 の Windows x64 検証では、SDK 0.0.16 と公式 Simulator 0.9.5 で星空とランニングの両画面を取得した。576 × 288 の表示で「土星」「方位」「高度」と距離・ペースが読め、タップとダブルタップはそれぞれ `select` と `back` になった。論理再接続で起動ページは再作成されず、新しい値を送るまで直前の表示が残った。実機のロック・通信断・復帰は未検証。模擬ホストの自動テストは SDK へ渡す JavaScript の文字列と呼出し順を検証する。Simulator は `onDeviceStatusChanged` を発行しないため、ここで試す切断はフィクスチャのボタンによる論理切断である。[公式 Simulator ガイド](https://github.com/even-realities/everything-evenhub/blob/main/plugins/everything-evenhub/skills/test-with-simulator/SKILL.md)
