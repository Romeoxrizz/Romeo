cmake_minimum_required(VERSION 3.16)
project(romeo_features LANGUAGES CXX)
add_library(romeo_features SHARED features.cpp)
set_target_properties(romeo_features PROPERTIES WINDOWS_EXPORT_ALL_SYMBOLS ON)
