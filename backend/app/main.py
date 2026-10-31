from fastapi import FastAPI

app = FastAPI(title="web-daw API")


@app.get("/health")
def health():
    return {"status": "ok"}