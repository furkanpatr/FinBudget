FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

COPY FinBudget.Api.csproj ./
RUN dotnet restore FinBudget.Api.csproj

COPY . .
RUN dotnet publish FinBudget.Api.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS final
RUN apt-get update && apt-get install -y --no-install-recommends libgssapi-krb5-2 poppler-utils tesseract-ocr tesseract-ocr-tur && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY --from=build /app/publish .
RUN install -d -o app -g app /app/DataProtection-Keys
USER app

ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080

ENTRYPOINT ["dotnet", "FinBudget.Api.dll"]
