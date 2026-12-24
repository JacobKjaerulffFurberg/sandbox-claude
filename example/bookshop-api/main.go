// A small API with books.
package main

import (
	"encoding/json"
	"log"
	"net/http"
)

type Book struct {
	Title string `json:"title"`
}

var books = []Book{{"The Little Prince"}, {"Emma"}, {"Frankenstein"}}

func main() {
	http.HandleFunc("GET /books", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(books)
	})
	log.Fatal(http.ListenAndServe(":8080", nil))
}
