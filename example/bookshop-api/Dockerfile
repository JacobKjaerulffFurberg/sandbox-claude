FROM golang:1.25-alpine AS build
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 go build -o /bookshop-api .

FROM scratch
COPY --from=build /bookshop-api /bookshop-api
EXPOSE 8080
CMD ["/bookshop-api"]
