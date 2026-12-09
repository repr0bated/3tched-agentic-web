//! Compiles op-grpc-bridge's perspective_door.rs on its own, with the two
//! crate items it uses stubbed exactly as the bridge defines them. It needs an
//! odbus-verified checkout next to this repository (../odbus-verified).
pub mod container_ui {
    pub fn setting(name: &str) -> anyhow::Result<Option<String>> {
        Ok(std::env::var(name).ok())
    }
}
pub mod container_ui_door {
    pub fn identity_header(name: &str) -> bool {
        name == "x-opdbus-sealed-id" || name == "authorization" || name == "x-ghostbridge-genesis"
            || name == "x-wireguard-pubkey" || name.starts_with("x-oracle-")
            || name.starts_with("x-opdbus-identity-") || name.starts_with("x-opdbus-verified-")
    }
}
#[path = "../../../odbus-verified/crates/op-grpc-bridge/src/perspective_door.rs"]
pub mod perspective_door;

/// Local stand-in for the UI door, for testing the check page only: the real
/// perspective routes plus a stub /api/schema. Not the container.
pub async fn serve_spike(address: &str) -> anyhow::Result<()> {
    let perspective = perspective_door::Perspective::new(
        op_identity::perspective::PerspectiveKey::generate(),
        "lab".to_owned(),
        "https://lab.example/lab_desk".to_owned(),
        "q83vEjRWeJq83vEjRWeJq83vEjRWeJq83vEjRWeJq80=",
    )?;
    let app = perspective_door::with_routes(
        axum::Router::new().route(
            "/api/schema",
            axum::routing::get(|| async { axum::Json(serde_json::json!({ "stub": true })) }),
        ),
        perspective,
    );
    axum::serve(tokio::net::TcpListener::bind(address).await?, app).await?;
    Ok(())
}
