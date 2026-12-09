#[tokio::main]
async fn main() -> anyhow::Result<()> {
    door_check::serve_spike("127.0.0.1:8098").await
}
