#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let address = std::env::var("SPIKE_ADDR").unwrap_or_else(|_| "127.0.0.1:8098".to_owned());
    door_check::serve_spike(&address).await
}
